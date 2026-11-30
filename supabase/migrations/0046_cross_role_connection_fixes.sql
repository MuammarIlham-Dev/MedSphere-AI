-- ============================================================================
-- Migration 0046: Cross-Role & Nested-Connection Convergence Fixes
-- ============================================================================
-- Fixes verified across Clusters A, B, C, and D:
-- 1. Messaging infinite RLS recursion & unqualified column leak; 0008 notification triggers
-- 2. Clinical, Telemedicine, Inpatient, Storage, Referrals & Dependent safety profiles
-- 3. Pharmacy (prescriptions.updated_at, verification QR, ready-share revocation, substitutions)
-- 4. Laboratory (remove FOR ALL regression, critical panic flags, amendments, barcodes, home phlebotomy)
-- 5. Blood Network (donor INSERT RLS, target-reached broadcast deadlock, cancellations, eligibility refresh)
-- 6. Organ Network (drop insecure/ambiguous overloads, MELD persistence, re-pledge, transit ownership)
-- 7. Emergency (get_emergency_medical_id columns, cancel_my_emergency orphan release, ER assignment preservation)
-- 8. Admin, Gov, Research & Auth (anomalies column request_count, super_admin escalation guard, k-anon national scope, MFA sync)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Messaging RLS & 0008 Notification Triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_conversation_participant(
  p_conversation_id uuid,
  p_user_id uuid DEFAULT auth.uid()
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversation_participants cp
    WHERE cp.conversation_id = p_conversation_id
      AND cp.user_id = p_user_id
  );
$$;

REVOKE ALL ON FUNCTION public.is_conversation_participant(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_conversation_participant(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS conversations_rw ON public.conversations;
DROP POLICY IF EXISTS conversations_read ON public.conversations;
CREATE POLICY conversations_read ON public.conversations
FOR SELECT USING (
  public.is_admin()
  OR public.is_conversation_participant(id)
);

DROP POLICY IF EXISTS participants_read ON public.conversation_participants;
DROP POLICY IF EXISTS participants_write ON public.conversation_participants;
CREATE POLICY participants_read ON public.conversation_participants
FOR SELECT USING (
  user_id = auth.uid()
  OR public.is_admin()
  OR public.is_conversation_participant(conversation_id)
);

DROP POLICY IF EXISTS messages_rw ON public.messages;
DROP POLICY IF EXISTS messages_read ON public.messages;
DROP POLICY IF EXISTS messages_insert ON public.messages;
CREATE POLICY messages_read ON public.messages
FOR SELECT USING (
  public.is_admin()
  OR public.is_conversation_participant(conversation_id)
);

CREATE POLICY messages_insert ON public.messages
FOR INSERT WITH CHECK (
  sender_id = auth.uid()
  AND public.is_conversation_participant(conversation_id)
);

CREATE OR REPLACE FUNCTION public.trg_notify_appointment_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.notifications (user_id, type, title, body, priority, data)
    VALUES (
      NEW.patient_id,
      'appointment_update',
      'Appointment ' || initcap(replace(NEW.status::text, '_', ' ')),
      'Your appointment status has changed to ' || replace(NEW.status::text, '_', ' ') || '.',
      'normal',
      jsonb_build_object('appointment_id', NEW.id, 'route', '/app/appointments')
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_emergency_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.notifications (user_id, type, title, body, priority, data)
    VALUES (
      NEW.reporter_id,
      'emergency_update',
      'Emergency ' || initcap(replace(NEW.status::text, '_', ' ')),
      'Emergency status updated to ' || replace(NEW.status::text, '_', ' ') || '.',
      'high',
      jsonb_build_object('emergency_id', NEW.id, 'route', '/app/emergency')
    );
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Clinical, Telemedicine, Inpatient, Storage, Referrals & Dependents
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_doctor_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN RETURN NEW; END IF;

  IF NOT public.is_admin()
     AND current_user <> 'supabase_admin'
     AND current_setting('medsphere.rating_update', true) IS DISTINCT FROM 'true' THEN
    NEW.rating_avg := OLD.rating_avg;
    NEW.rating_count := OLD.rating_count;
  END IF;

  IF NEW.verification IS DISTINCT FROM OLD.verification
     AND current_setting('medsphere.verification_update', true) IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Doctor verification is managed through the verification workflow';
  END IF;

  IF (NEW.verified_at IS DISTINCT FROM OLD.verified_at
      OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verification_reason IS DISTINCT FROM OLD.verification_reason
      OR NEW.verification_due_at IS DISTINCT FROM OLD.verification_due_at)
     AND current_setting('medsphere.verification_update', true) IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Doctor verification metadata is managed through the verification workflow';
  END IF;

  IF current_user <> 'supabase_admin'
     AND current_setting('medsphere.affiliation_update', true) IS DISTINCT FROM 'true' THEN
    IF NEW.specialty IS DISTINCT FROM OLD.specialty
       OR NEW.license_no IS DISTINCT FROM OLD.license_no
       OR NEW.qualifications IS DISTINCT FROM OLD.qualifications
       OR NEW.hospital_id IS DISTINCT FROM OLD.hospital_id
       OR NEW.experience_years IS DISTINCT FROM OLD.experience_years THEN
      NEW.verification = 'pending';
      NEW.verified_at = NULL;
      NEW.verified_by = NULL;
      NEW.verification_due_at = NULL;
      NEW.verification_reason = 'Professional profile changed; re-verification required';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_treating_doctor(p_patient uuid, p_doctor uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_doctor IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.patient_id = p_patient
        AND a.doctor_id = p_doctor
        AND a.status IN ('confirmed', 'checked_in', 'in_progress', 'completed')
    )
    OR EXISTS (
      SELECT 1 FROM public.admissions adm
      WHERE adm.patient_id = p_patient
        AND adm.doctor_id = p_doctor
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_read_patient_document_object(
  p_bucket text,
  p_name text
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_file public.files%ROWTYPE;
  v_doc_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  IF public.is_admin() THEN RETURN true; END IF;

  SELECT * INTO v_file
  FROM public.files
  WHERE bucket = p_bucket AND path = p_name
  LIMIT 1;

  IF NOT FOUND THEN RETURN false; END IF;
  IF v_file.owner_id = auth.uid() THEN RETURN true; END IF;

  IF p_bucket = 'documents' AND public.current_role() = 'doctor' THEN
    SELECT id INTO v_doc_id
    FROM public.doctors
    WHERE profile_id = auth.uid() AND public.doctor_verification_eligible(id);
    IF v_doc_id IS NOT NULL AND public.is_treating_doctor(v_file.owner_id, v_doc_id) THEN
      RETURN true;
    END IF;
  END IF;

  IF p_bucket IN ('documents', 'consent') AND public.current_role() = 'organ_authority' THEN
    IF EXISTS (
      SELECT 1 FROM public.organ_donors od
      WHERE od.consent_file_id = v_file.id
    ) THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.can_read_patient_document_object(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_read_patient_document_object(text, text) TO authenticated;

DROP POLICY IF EXISTS storage_clinical_authorized_read ON storage.objects;
CREATE POLICY storage_clinical_authorized_read ON storage.objects
FOR SELECT USING (
  bucket_id IN ('documents', 'consent')
  AND public.can_read_patient_document_object(bucket_id, name)
);

CREATE OR REPLACE FUNCTION public.book_appointment(
  p_doctor_id uuid,
  p_hospital_id uuid DEFAULT NULL,
  p_scheduled_at timestamptz DEFAULT now(),
  p_duration_min int DEFAULT 15,
  p_type consultation_type DEFAULT 'clinic',
  p_reason text DEFAULT NULL
) RETURNS public.appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result public.appointments;
  next_token int;
  requested_day date := (p_scheduled_at AT TIME ZONE 'Asia/Dhaka')::date;
  requested_time time := (p_scheduled_at AT TIME ZONE 'Asia/Dhaka')::time;
  requested_dow int := extract(dow FROM p_scheduled_at AT TIME ZONE 'Asia/Dhaka');
  v_doctor_fee numeric(10,2);
  v_doc_profile uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_scheduled_at <= now() THEN RAISE EXCEPTION 'appointment must be in the future'; END IF;
  IF p_duration_min NOT BETWEEN 5 AND 120 THEN RAISE EXCEPTION 'invalid duration'; END IF;

  SELECT consultation_fee, profile_id INTO v_doctor_fee, v_doc_profile
  FROM public.doctors d
  WHERE d.id = p_doctor_id AND public.doctor_verification_eligible(d.id)
    AND (p_hospital_id IS NULL OR d.hospital_id = p_hospital_id)
    AND ((p_type = 'video' AND d.video_enabled) OR (p_type = 'clinic' AND d.clinic_enabled));

  IF NOT FOUND THEN RAISE EXCEPTION 'doctor is unavailable for this consultation'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.doctor_schedules s
    WHERE s.doctor_id = p_doctor_id AND s.is_active AND s.type = p_type
      AND s.weekday = requested_dow
      AND requested_time >= s.start_time
      AND (requested_time + make_interval(mins => p_duration_min))::time <= s.end_time
  ) THEN
    RAISE EXCEPTION 'selected time is outside the doctor schedule';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_doctor_id::text || ':' || requested_day::text, 0));

  IF EXISTS (
    SELECT 1 FROM public.appointments a
    WHERE a.doctor_id = p_doctor_id
      AND a.status NOT IN ('cancelled', 'no_show')
      AND tstzrange(a.scheduled_at, a.scheduled_at + make_interval(mins => a.duration_min), '[)')
          && tstzrange(p_scheduled_at, p_scheduled_at + make_interval(mins => p_duration_min), '[)')
  ) THEN
    RAISE EXCEPTION 'this time slot is already booked';
  END IF;

  SELECT COALESCE(MAX(token_number), 0) + 1 INTO next_token
  FROM public.appointments
  WHERE doctor_id = p_doctor_id AND day = requested_day;

  INSERT INTO public.appointments (
    patient_id, doctor_id, hospital_id, scheduled_at, duration_min, type, status, token_number, reason, amount_charged
  ) VALUES (
    auth.uid(), p_doctor_id, p_hospital_id, p_scheduled_at, p_duration_min, p_type, 'booked', next_token,
    NULLIF(trim(COALESCE(p_reason, '')), ''), v_doctor_fee
  ) RETURNING * INTO result;

  IF v_doc_profile IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data, priority)
    VALUES (
      v_doc_profile,
      'appointment.booked',
      'New appointment booked',
      'A patient booked Token #' || next_token || ' for ' || to_char(p_scheduled_at AT TIME ZONE 'Asia/Dhaka', 'DD Mon HH24:MI') || '.',
      jsonb_build_object('appointment_id', result.id, 'route', '/app/doctor'),
      'normal'
    );
  END IF;

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.walk_in_triage_appointment(
  p_hospital_id uuid,
  p_patient_dhi text,
  p_doctor_id uuid,
  p_acuity_level smallint,
  p_reason text
) RETURNS public.appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pat uuid;
  v_doc public.doctors%ROWTYPE;
  v_day date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  v_token int;
  v_apt public.appointments%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.hospitals h
    WHERE h.id = p_hospital_id AND h.owner_id = auth.uid() AND h.verification = 'verified'
  ) THEN
    RAISE EXCEPTION 'verified hospital access required';
  END IF;
  IF p_acuity_level < 1 OR p_acuity_level > 5 THEN
    RAISE EXCEPTION 'ESI acuity level must be between 1 and 5';
  END IF;

  SELECT id INTO v_pat FROM public.profiles WHERE upper(digital_health_id) = upper(trim(p_patient_dhi));
  IF v_pat IS NULL THEN RAISE EXCEPTION 'patient Digital Health ID not found'; END IF;

  SELECT * INTO v_doc
  FROM public.doctors
  WHERE id = p_doctor_id
    AND hospital_id = p_hospital_id
    AND public.doctor_verification_eligible(id);
  IF NOT FOUND THEN RAISE EXCEPTION 'verified affiliated doctor required'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_doc.id::text || ':' || v_day::text, 0));

  SELECT COALESCE(MAX(token_number), 0) + 1 INTO v_token
  FROM public.appointments
  WHERE doctor_id = v_doc.id AND day = v_day;

  INSERT INTO public.appointments (
    patient_id, doctor_id, hospital_id, scheduled_at, duration_min, type, status, token_number, reason, amount_charged
  ) VALUES (
    v_pat, v_doc.id, p_hospital_id, now(), 15, 'clinic', 'checked_in', v_token,
    '[ESI-' || p_acuity_level::text || ' Walk-in] ' || trim(p_reason), v_doc.consultation_fee
  ) RETURNING * INTO v_apt;

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES
    (v_pat, 'walk_in_checked_in', 'Walk-in triage checked in', 'Token #' || v_token || ' assigned at hospital queue.', jsonb_build_object('appointment_id', v_apt.id, 'route', '/app/appointments'), 'high'),
    (v_doc.profile_id, 'walk_in_checked_in', 'ESI-' || p_acuity_level::text || ' walk-in patient waiting', trim(p_reason), jsonb_build_object('appointment_id', v_apt.id, 'route', '/app/doctor'), CASE WHEN p_acuity_level <= 2 THEN 'critical' ELSE 'high' END);

  RETURN v_apt;
END;
$$;

DROP POLICY IF EXISTS referrals_read ON public.clinical_referrals;
CREATE POLICY referrals_read ON public.clinical_referrals
FOR SELECT USING (
  patient_id = auth.uid()
  OR public.is_admin()
  OR referring_doctor_id = (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
  OR target_doctor_id = (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.appointments a
    JOIN public.doctors d ON d.id = a.doctor_id
    WHERE a.id = booked_appointment_id AND d.profile_id = auth.uid()
  )
);

CREATE OR REPLACE FUNCTION public.attach_appointment_context(
  p_appointment_id uuid,
  p_intake_json jsonb DEFAULT '{}'::jsonb,
  p_referral_id uuid DEFAULT NULL,
  p_dependent_id uuid DEFAULT NULL
) RETURNS public.appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_apt public.appointments%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  IF p_dependent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.patient_dependents pd
    WHERE pd.id = p_dependent_id AND pd.guardian_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'dependent profile not found';
  END IF;

  UPDATE public.appointments
  SET intake_json = COALESCE(p_intake_json, '{}'::jsonb),
      referral_id = COALESCE(p_referral_id, referral_id),
      dependent_id = COALESCE(p_dependent_id, dependent_id)
  WHERE id = p_appointment_id AND patient_id = auth.uid()
  RETURNING * INTO v_apt;

  IF NOT FOUND THEN RAISE EXCEPTION 'appointment not found'; END IF;

  IF p_referral_id IS NOT NULL THEN
    UPDATE public.clinical_referrals
    SET status = 'booked',
        booked_appointment_id = v_apt.id,
        target_doctor_id = COALESCE(target_doctor_id, v_apt.doctor_id)
    WHERE id = p_referral_id AND patient_id = auth.uid() AND status = 'open';
  END IF;

  RETURN v_apt;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_sync_referral_with_appointment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status AND NEW.referral_id IS NOT NULL THEN
    IF NEW.status = 'completed' THEN
      UPDATE public.clinical_referrals
      SET status = 'completed'
      WHERE id = NEW.referral_id AND booked_appointment_id = NEW.id AND status = 'booked';
    ELSIF NEW.status IN ('cancelled', 'no_show') THEN
      UPDATE public.clinical_referrals
      SET status = 'open', booked_appointment_id = NULL
      WHERE id = NEW.referral_id AND booked_appointment_id = NEW.id AND status = 'booked';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointment_sync_referral ON public.appointments;
CREATE TRIGGER trg_appointment_sync_referral
AFTER UPDATE OF status ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.trg_sync_referral_with_appointment();

CREATE OR REPLACE FUNCTION public.get_doctor_encounter_safety_profile(p_appointment_id uuid)
RETURNS TABLE (
  allergies text[],
  chronic_conditions text[],
  emergency_contacts jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_doctor uuid;
  v_apt public.appointments%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT id INTO v_caller_doctor
  FROM public.doctors
  WHERE profile_id = auth.uid() AND public.doctor_verification_eligible(id);

  IF v_caller_doctor IS NULL THEN RAISE EXCEPTION 'verified doctor required'; END IF;

  SELECT * INTO v_apt
  FROM public.appointments
  WHERE id = p_appointment_id
    AND doctor_id = v_caller_doctor
    AND status NOT IN ('cancelled', 'no_show');

  IF NOT FOUND THEN RAISE EXCEPTION 'encounter not accessible'; END IF;

  IF v_apt.dependent_id IS NOT NULL THEN
    RETURN QUERY
    SELECT
      COALESCE(pd.allergies, '{}'::text[]),
      COALESCE(pd.chronic_conditions, '{}'::text[]),
      COALESCE(p.emergency_contacts, '[]'::jsonb)
    FROM public.profiles p
    JOIN public.patient_dependents pd ON pd.id = v_apt.dependent_id AND pd.guardian_id = p.id
    WHERE p.id = v_apt.patient_id;
    IF FOUND THEN RETURN; END IF;
  END IF;

  RETURN QUERY
  SELECT
    COALESCE(pp.allergies, '{}'::text[]),
    COALESCE(pp.chronic_conditions, '{}'::text[]),
    COALESCE(p.emergency_contacts, '[]'::jsonb)
  FROM public.profiles p
  LEFT JOIN public.patient_profiles pp ON pp.profile_id = p.id
  WHERE p.id = v_apt.patient_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_telemedicine_in_call_note(
  p_appointment_id uuid,
  p_diagnosis text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_care_plan text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc_id uuid;
  v_apt public.appointments%ROWTYPE;
  v_region text;
  v_record_id uuid := gen_random_uuid();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT id INTO v_doc_id
  FROM public.doctors
  WHERE profile_id = auth.uid() AND public.doctor_verification_eligible(id);
  IF v_doc_id IS NULL THEN RAISE EXCEPTION 'verified doctor required'; END IF;

  SELECT * INTO v_apt
  FROM public.appointments
  WHERE id = p_appointment_id
    AND doctor_id = v_doc_id
    AND type = 'video'
    AND status IN ('confirmed', 'checked_in', 'in_progress')
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'active telemedicine encounter not found'; END IF;

  IF COALESCE(trim(p_diagnosis), '') = ''
     AND COALESCE(trim(p_notes), '') = ''
     AND COALESCE(trim(p_care_plan), '') = '' THEN
    RAISE EXCEPTION 'note content is required';
  END IF;

  IF v_apt.status = 'confirmed' THEN
    UPDATE public.appointments SET status = 'in_progress' WHERE id = v_apt.id;
  END IF;

  SELECT COALESCE(region_id, 'national') INTO v_region FROM public.profiles WHERE id = v_apt.patient_id;

  INSERT INTO public.medical_records (
    id, patient_id, doctor_id, type, title, diagnosis, notes, care_plan, region_id
  ) VALUES (
    v_record_id,
    v_apt.patient_id,
    v_doc_id,
    'note',
    'Telemedicine In-Call Note',
    NULLIF(left(trim(COALESCE(p_diagnosis, '')), 500), ''),
    NULLIF(left(trim(COALESCE(p_notes, '')), 4000), ''),
    NULLIF(left(trim(COALESCE(p_care_plan, '')), 2000), ''),
    COALESCE(v_region, 'national')
  );

  RETURN v_record_id;
END;
$$;

REVOKE ALL ON FUNCTION public.save_telemedicine_in_call_note(uuid, text, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_telemedicine_in_call_note(uuid, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_telemedicine_joined(p_session_id uuid)
RETURNS public.telemedicine_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.telemedicine_sessions%rowtype;
  a public.appointments%rowtype;
  d public.doctors%rowtype;
BEGIN
  SELECT ts.* INTO s
  FROM public.telemedicine_sessions ts
  JOIN public.appointments a0 ON a0.id = ts.appointment_id
  WHERE ts.id = p_session_id
    AND (a0.patient_id = auth.uid() OR a0.doctor_id = (SELECT id FROM public.doctors WHERE profile_id = auth.uid()))
  FOR UPDATE;

  IF NOT FOUND OR s.status IN ('ended', 'cancelled') THEN
    RAISE EXCEPTION 'telemedicine session unavailable';
  END IF;

  IF s.expires_at < now() THEN
    RAISE EXCEPTION 'telemedicine session window has expired';
  END IF;

  SELECT * INTO a FROM public.appointments WHERE id = s.appointment_id;
  IF a.status NOT IN ('confirmed', 'checked_in', 'in_progress') THEN
    RAISE EXCEPTION 'video consultation is no longer open';
  END IF;
  SELECT * INTO d FROM public.doctors WHERE id = a.doctor_id;

  IF d.profile_id = auth.uid() AND NOT public.doctor_verification_eligible(d.id) THEN
    RAISE EXCEPTION 'doctor verification is not currently active';
  END IF;

  IF auth.uid() = a.patient_id THEN
    UPDATE public.telemedicine_sessions
       SET patient_active = true,
           patient_joined_at = COALESCE(patient_joined_at, now()),
           patient_last_seen_at = now(),
           status = CASE WHEN doctor_active THEN 'live' ELSE 'waiting' END,
           started_at = CASE WHEN doctor_active AND started_at IS NULL THEN now() ELSE started_at END,
           updated_at = now()
     WHERE id = s.id
     RETURNING * INTO s;
  ELSE
    UPDATE public.telemedicine_sessions
       SET doctor_active = true,
           doctor_joined_at = COALESCE(doctor_joined_at, now()),
           doctor_last_seen_at = now(),
           status = CASE WHEN patient_active THEN 'live' ELSE 'waiting' END,
           started_at = CASE WHEN patient_active AND started_at IS NULL THEN now() ELSE started_at END,
           updated_at = now()
     WHERE id = s.id
     RETURNING * INTO s;

    IF a.status = 'confirmed' THEN
      UPDATE public.appointments SET status = 'in_progress' WHERE id = a.id;
    END IF;
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(), 'telemedicine.joined', 'telemedicine_sessions', s.id::text,
    jsonb_build_object('appointment_id', s.appointment_id)
  );

  RETURN s;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_hospital_bed_status(
  p_bed_id uuid,
  p_status text,
  p_notes text DEFAULT NULL
) RETURNS public.hospital_beds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE b public.hospital_beds%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_status NOT IN ('available', 'cleaning', 'maintenance', 'blocked') THEN
    RAISE EXCEPTION 'unsupported housekeeping status';
  END IF;

  SELECT hb.* INTO b
  FROM public.hospital_beds hb
  JOIN public.hospitals h ON h.id = hb.hospital_id
  WHERE hb.id = p_bed_id
    AND (public.is_admin() OR (h.owner_id = auth.uid() AND h.verification = 'verified'))
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'verified hospital bed access required'; END IF;
  IF b.status IN ('occupied', 'reserved') THEN
    RAISE EXCEPTION 'cannot overwrite reserved or occupied bed directly';
  END IF;

  UPDATE public.hospital_beds
  SET status = p_status,
      notes = COALESCE(NULLIF(trim(COALESCE(p_notes, '')), ''), notes),
      updated_at = now()
  WHERE id = p_bed_id
  RETURNING * INTO b;

  RETURN b;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_hospital_affiliation(
  p_request_id uuid,
  p_approve boolean,
  p_notes text DEFAULT NULL
) RETURNS public.hospital_doctor_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.hospital_doctor_requests%ROWTYPE;
  v_doc_user uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT r.* INTO v_req
  FROM public.hospital_doctor_requests r
  JOIN public.hospitals h ON h.id = r.hospital_id
  WHERE r.id = p_request_id
    AND (public.is_admin() OR (h.owner_id = auth.uid() AND h.verification = 'verified'))
  FOR UPDATE;
  IF NOT FOUND OR v_req.status <> 'pending' THEN RAISE EXCEPTION 'pending affiliation request not found'; END IF;

  IF p_approve THEN
    PERFORM set_config('medsphere.affiliation_update', 'true', true);
    UPDATE public.doctors SET hospital_id = v_req.hospital_id WHERE id = v_req.doctor_id;
  END IF;

  UPDATE public.hospital_doctor_requests
  SET status = CASE WHEN p_approve THEN 'approved' ELSE 'declined' END,
      notes = COALESCE(NULLIF(trim(COALESCE(p_notes, '')), ''), notes),
      reviewed_by = auth.uid(),
      reviewed_at = now()
  WHERE id = v_req.id
  RETURNING * INTO v_req;

  SELECT profile_id INTO v_doc_user FROM public.doctors WHERE id = v_req.doctor_id;
  IF v_doc_user IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, type, title, body, data, priority)
    VALUES (
      v_doc_user,
      'hospital_affiliation_decision',
      'Hospital affiliation ' || v_req.status,
      COALESCE(v_req.notes, 'Your hospital roster request was updated.'),
      jsonb_build_object('hospital_id', v_req.hospital_id, 'route', '/app/doctor'),
      'high'
    );
  END IF;

  RETURN v_req;
END;
$$;

CREATE OR REPLACE FUNCTION public.schedule_hospital_procedure(
  p_hospital_id uuid,
  p_patient_dhi text,
  p_doctor_id uuid,
  p_ot_room text,
  p_procedure_name text,
  p_scheduled_at timestamptz,
  p_notes text DEFAULT NULL
) RETURNS public.procedure_schedules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pat uuid;
  v_row public.procedure_schedules%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.hospitals h
    WHERE h.id = p_hospital_id AND h.owner_id = auth.uid() AND h.verification = 'verified'
  ) THEN
    RAISE EXCEPTION 'verified hospital access required';
  END IF;

  SELECT id INTO v_pat FROM public.profiles WHERE upper(digital_health_id) = upper(trim(p_patient_dhi));
  IF v_pat IS NULL THEN RAISE EXCEPTION 'patient Digital Health ID not found'; END IF;

  INSERT INTO public.procedure_schedules (
    hospital_id, patient_id, doctor_id, ot_room, procedure_name, scheduled_at, notes
  ) VALUES (
    p_hospital_id, v_pat, p_doctor_id, trim(p_ot_room), trim(p_procedure_name), p_scheduled_at, NULLIF(trim(COALESCE(p_notes, '')), '')
  ) RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_hospital_er_status(
  p_hospital_id uuid,
  p_er_diversion boolean,
  p_trauma_level smallint DEFAULT NULL
) RETURNS public.hospitals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_h public.hospitals%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  UPDATE public.hospitals
  SET er_diversion = COALESCE(p_er_diversion, false),
      trauma_level = COALESCE(p_trauma_level, trauma_level),
      updated_at = now()
  WHERE id = p_hospital_id
    AND (public.is_admin() OR (owner_id = auth.uid() AND verification = 'verified'))
  RETURNING * INTO v_h;
  IF NOT FOUND THEN RAISE EXCEPTION 'verified hospital access required'; END IF;
  RETURN v_h;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_verified_doctors_public()
RETURNS TABLE (
  id uuid,
  profile_id uuid,
  hospital_id uuid,
  specialty text,
  qualifications text[],
  languages text[],
  experience_years int,
  consultation_fee numeric(10,2),
  video_enabled boolean,
  clinic_enabled boolean,
  bio text,
  rating_avg numeric,
  rating_count int,
  full_name text,
  avatar_url text,
  city text,
  gender text,
  phone text,
  hospital_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    d.id,
    d.profile_id,
    d.hospital_id,
    d.specialty,
    d.qualifications,
    d.languages,
    d.experience_years,
    d.consultation_fee,
    d.video_enabled,
    d.clinic_enabled,
    d.bio,
    d.rating_avg::numeric,
    d.rating_count,
    p.full_name,
    p.avatar_url,
    COALESCE(h.city, p.city) AS city,
    p.gender::text AS gender,
    CASE WHEN h.verification = 'verified' THEN h.phone ELSE NULL END AS phone,
    CASE WHEN h.verification = 'verified' THEN h.name ELSE NULL END AS hospital_name
  FROM public.doctors d
  JOIN public.profiles p ON p.id = d.profile_id
  LEFT JOIN public.hospitals h ON h.id = d.hospital_id
  WHERE public.doctor_verification_eligible(d.id);
$$;

-- ---------------------------------------------------------------------------
-- 3. Pharmacy & Laboratory Fixes
-- ---------------------------------------------------------------------------
ALTER TABLE public.prescriptions
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS trg_updated_at ON public.prescriptions;
SELECT public.apply_updated_at('public.prescriptions');

DROP FUNCTION IF EXISTS public.share_prescription_with_pharmacy(uuid, uuid);

CREATE OR REPLACE FUNCTION public.cancel_prescription_pharmacy_share(
  p_share_id uuid
) RETURNS public.prescription_pharmacy_shares
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result public.prescription_pharmacy_shares;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  UPDATE public.prescription_pharmacy_shares
  SET status = 'cancelled'
  WHERE id = p_share_id
    AND patient_id = auth.uid()
    AND status IN ('shared', 'accepted', 'ready')
  RETURNING * INTO result;

  IF NOT FOUND THEN RAISE EXCEPTION 'share not found or cannot be revoked'; END IF;
  RETURN result;
END;
$$;

DROP POLICY IF EXISTS prescriptions_read ON public.prescriptions;
CREATE POLICY prescriptions_read ON public.prescriptions FOR SELECT USING (
  patient_id = auth.uid()
  OR public.is_admin()
  OR (public.current_role() = 'doctor' AND public.is_treating_doctor(
    patient_id, (SELECT id FROM public.doctors WHERE profile_id = auth.uid())
  ))
  OR (public.current_role() = 'pharmacy' AND EXISTS (
    SELECT 1
    FROM public.prescription_pharmacy_shares s
    JOIN public.pharmacies ph ON ph.id = s.pharmacy_id
    WHERE s.prescription_id = public.prescriptions.id
      AND s.status IN ('shared', 'accepted', 'ready', 'fulfilled')
      AND ph.owner_id = auth.uid()
      AND ph.verification = 'verified'
  ))
);

DROP POLICY IF EXISTS prescription_items_read ON public.prescription_items;
CREATE POLICY prescription_items_read ON public.prescription_items FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.prescriptions p
    WHERE p.id = prescription_id
      AND (
        p.patient_id = auth.uid()
        OR public.is_admin()
        OR (public.current_role() = 'doctor' AND public.is_treating_doctor(
          p.patient_id, (SELECT id FROM public.doctors WHERE profile_id = auth.uid())
        ))
        OR (public.current_role() = 'pharmacy' AND EXISTS (
          SELECT 1
          FROM public.prescription_pharmacy_shares s
          JOIN public.pharmacies ph ON ph.id = s.pharmacy_id
          WHERE s.prescription_id = p.id
            AND s.status IN ('shared', 'accepted', 'ready', 'fulfilled')
            AND ph.owner_id = auth.uid()
            AND ph.verification = 'verified'
        ))
      )
  )
);

DROP FUNCTION IF EXISTS public.get_pharmacy_incoming_prescriptions(uuid);
CREATE OR REPLACE FUNCTION public.get_pharmacy_incoming_prescriptions(p_pharmacy_id uuid)
RETURNS TABLE (
  share_id uuid,
  prescription_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  rx_status text,
  share_status text,
  share_updated_at timestamptz,
  delivery_requested boolean,
  fulfillment_notes text,
  is_partial boolean,
  dispensed_total numeric,
  receipt_code text,
  verification_code text,
  doctor_specialty text,
  patient_name text,
  patient_dhi_suffix text,
  delivery_phone text,
  delivery_address text,
  patient_allergies text[],
  items jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF public.current_role() <> 'pharmacy' AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'pharmacy role required';
  END IF;

  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.pharmacies ph
    WHERE ph.id = p_pharmacy_id AND ph.owner_id = auth.uid() AND ph.verification = 'verified'
  ) THEN
    RAISE EXCEPTION 'verified pharmacy access required';
  END IF;

  RETURN QUERY
  SELECT
    s.id AS share_id,
    rx.id AS prescription_id,
    rx.created_at,
    rx.updated_at,
    rx.status AS rx_status,
    s.status AS share_status,
    s.updated_at AS share_updated_at,
    s.delivery_requested,
    s.fulfillment_notes,
    s.is_partial,
    s.dispensed_total,
    s.receipt_code,
    (
      'MSRX-'
      || rpad(left(norm.rx_clean, 6), 6, '0')
      || '-'
      || lpad(right(norm.dhi_clean, 4), 4, '0')
      || '-'
      || public._fnv1a32_base36(norm.rx_clean || ':' || norm.dhi_clean || ':MEDSPHERE')
    ) AS verification_code,
    d.specialty AS doctor_specialty,
    pat.full_name AS patient_name,
    COALESCE('****' || RIGHT(pat.digital_health_id, 4), '****') AS patient_dhi_suffix,
    CASE WHEN s.delivery_requested THEN pat.phone ELSE NULL END AS delivery_phone,
    CASE WHEN s.delivery_requested THEN COALESCE(pat.address, pat.city) ELSE NULL END AS delivery_address,
    COALESCE(pp.allergies, '{}'::text[]) AS patient_allergies,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pi.id,
        'medicine_id', pi.medicine_id,
        'medicine_name', m.name,
        'generic_name', m.generic_name,
        'atc_code', m.atc_code,
        'is_controlled', COALESCE(m.is_controlled, false),
        'dosage', pi.dosage,
        'frequency', pi.frequency,
        'duration_days', pi.duration_days,
        'stocked_qty', COALESCE(inv.quantity, 0),
        'unit_price', COALESCE(inv.price, 0),
        'batch_no', inv.batch_no,
        'expires_at', inv.expires_at
      ))
      FROM public.prescription_items pi
      JOIN public.medicines m ON m.id = pi.medicine_id
      LEFT JOIN public.pharmacy_inventory inv ON inv.pharmacy_id = s.pharmacy_id AND inv.medicine_id = pi.medicine_id
      WHERE pi.prescription_id = rx.id
    ), '[]'::jsonb) AS items
  FROM public.prescription_pharmacy_shares s
  JOIN public.prescriptions rx ON rx.id = s.prescription_id
  JOIN public.doctors d ON d.id = rx.doctor_id
  JOIN public.profiles pat ON pat.id = rx.patient_id
  LEFT JOIN public.patient_profiles pp ON pp.profile_id = rx.patient_id
  CROSS JOIN LATERAL (
    SELECT
      upper(regexp_replace(rx.id::text, '[^a-zA-Z0-9]', '', 'g')) AS rx_clean,
      COALESCE(NULLIF(upper(regexp_replace(COALESCE(pat.digital_health_id, ''), '[^a-zA-Z0-9]', '', 'g')), ''), 'ANON') AS dhi_clean
  ) norm
  WHERE s.pharmacy_id = p_pharmacy_id
    AND s.status IN ('shared', 'accepted', 'ready', 'fulfilled')
  ORDER BY s.updated_at DESC
  LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.get_pharmacy_incoming_prescriptions(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_incoming_prescriptions(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.fulfill_prescription_share(
  p_share_id uuid,
  p_partial boolean DEFAULT false,
  p_notes text DEFAULT NULL
) RETURNS public.prescriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  share_row public.prescription_pharmacy_shares;
  result public.prescriptions;
  v_total numeric(10,2) := 0;
  v_items jsonb := '[]'::jsonb;
  v_item_count int := 0;
  v_stocked_count int := 0;
  v_receipt text;
  rec record;
  v_packs int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF public.current_role() <> 'pharmacy' THEN RAISE EXCEPTION 'pharmacy role required'; END IF;

  SELECT s.* INTO share_row
  FROM public.prescription_pharmacy_shares s
  JOIN public.pharmacies ph ON ph.id = s.pharmacy_id
  WHERE s.id = p_share_id
    AND ph.owner_id = auth.uid()
    AND ph.verification = 'verified'
    AND s.status IN ('shared', 'accepted', 'ready')
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'prescription share is not available'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.prescriptions
    WHERE id = share_row.prescription_id AND status IN ('active', 'pending')
  ) THEN
    RAISE EXCEPTION 'prescription is no longer available for fulfillment';
  END IF;

  FOR rec IN
    SELECT pi.id AS item_id, pi.medicine_id, m.name AS medicine_name, pi.duration_days,
           inv.quantity, inv.price, inv.expires_at
    FROM public.prescription_items pi
    JOIN public.medicines m ON m.id = pi.medicine_id
    LEFT JOIN public.pharmacy_inventory inv
      ON inv.pharmacy_id = share_row.pharmacy_id AND inv.medicine_id = pi.medicine_id
    WHERE pi.prescription_id = share_row.prescription_id
  LOOP
    v_item_count := v_item_count + 1;
    v_packs := GREATEST(1, LEAST(CEIL(COALESCE(NULLIF(rec.duration_days, 0), 1)::numeric / 30.0)::int, 3));

    IF COALESCE(rec.quantity, 0) > 0 THEN
      IF rec.expires_at IS NOT NULL AND rec.expires_at < current_date THEN
        RAISE EXCEPTION 'Cannot dispense expired stock batch for %', rec.medicine_name;
      END IF;
      v_stocked_count := v_stocked_count + 1;
      v_packs := LEAST(v_packs, rec.quantity);
      UPDATE public.pharmacy_inventory
      SET quantity = GREATEST(0, quantity - v_packs), updated_at = now()
      WHERE pharmacy_id = share_row.pharmacy_id AND medicine_id = rec.medicine_id;

      v_total := v_total + (COALESCE(rec.price, 0) * v_packs);
      v_items := v_items || jsonb_build_object(
        'medicine_name', rec.medicine_name,
        'packs_dispensed', v_packs,
        'unit_price', COALESCE(rec.price, 0),
        'line_total', COALESCE(rec.price, 0) * v_packs
      );
    END IF;
  END LOOP;

  IF v_stocked_count = 0 AND v_item_count > 0 THEN
    RAISE EXCEPTION 'None of the prescribed medicines are currently in stock at this pharmacy';
  END IF;
  IF NOT p_partial AND v_stocked_count < v_item_count THEN
    RAISE EXCEPTION 'Not all items are in stock; use Partial Dispense if dispensing available items only';
  END IF;

  v_receipt := 'RX-' || UPPER(LEFT(replace(share_row.id::text, '-', ''), 8));

  UPDATE public.prescription_pharmacy_shares
  SET status = 'fulfilled',
      is_partial = (p_partial AND v_stocked_count < v_item_count),
      dispensed_total = round(v_total, 2),
      dispensed_items = v_items,
      receipt_code = v_receipt,
      fulfillment_notes = COALESCE(NULLIF(trim(COALESCE(p_notes, '')), ''), fulfillment_notes)
  WHERE id = share_row.id;

  UPDATE public.prescription_pharmacy_shares
  SET status = 'cancelled'
  WHERE prescription_id = share_row.prescription_id
    AND id <> share_row.id
    AND status IN ('shared', 'accepted', 'ready');

  UPDATE public.prescriptions
  SET status = CASE WHEN p_partial AND v_stocked_count < v_item_count THEN 'active' ELSE 'fulfilled' END
  WHERE id = share_row.prescription_id
  RETURNING * INTO result;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (
    share_row.patient_id,
    'pharmacy_fulfilled',
    CASE WHEN p_partial AND v_stocked_count < v_item_count THEN 'Prescription partially dispensed' ELSE 'Prescription fulfilled' END,
    'Receipt ' || v_receipt || ' · Total ৳' || round(v_total, 2)::text,
    jsonb_build_object('prescription_id', share_row.prescription_id, 'receipt_code', v_receipt, 'route', '/app/records'),
    'normal'
  );

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_pharmacy_stock_availability(p_prescription_id uuid)
RETURNS TABLE (
  pharmacy_id uuid,
  name text,
  city text,
  delivery_enabled boolean,
  matched_items int,
  total_items int,
  estimated_total numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_total int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.prescriptions p WHERE p.id = p_prescription_id AND p.patient_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'prescription not found';
  END IF;

  SELECT COUNT(*)::int INTO v_total FROM public.prescription_items WHERE prescription_id = p_prescription_id;

  RETURN QUERY
  SELECT
    ph.id AS pharmacy_id,
    ph.name,
    ph.city,
    ph.delivery_enabled,
    COUNT(inv.medicine_id) FILTER (
      WHERE inv.quantity > 0 AND (inv.expires_at IS NULL OR inv.expires_at >= current_date)
    )::int AS matched_items,
    v_total AS total_items,
    COALESCE(SUM(inv.price) FILTER (
      WHERE inv.quantity > 0 AND (inv.expires_at IS NULL OR inv.expires_at >= current_date)
    ), 0)::numeric(10, 2) AS estimated_total
  FROM public.pharmacies ph
  LEFT JOIN public.prescription_items pi ON pi.prescription_id = p_prescription_id
  LEFT JOIN public.pharmacy_inventory inv ON inv.pharmacy_id = ph.id AND inv.medicine_id = pi.medicine_id
  WHERE ph.verification = 'verified'
  GROUP BY ph.id, ph.name, ph.city, ph.delivery_enabled
  ORDER BY matched_items DESC, ph.delivery_enabled DESC, ph.name ASC
  LIMIT 100;
END;
$$;

CREATE OR REPLACE FUNCTION public.request_prescription_substitution(
  p_share_id uuid,
  p_item_id uuid,
  p_suggested_medicine_id uuid,
  p_reason text
) RETURNS public.prescription_substitutions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_share public.prescription_pharmacy_shares%ROWTYPE;
  v_rx public.prescriptions%ROWTYPE;
  v_sub public.prescription_substitutions%ROWTYPE;
  v_doc_user uuid;
  v_patient_name text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF public.current_role() <> 'pharmacy' THEN RAISE EXCEPTION 'pharmacy role required'; END IF;

  SELECT s.* INTO v_share
  FROM public.prescription_pharmacy_shares s
  JOIN public.pharmacies ph ON ph.id = s.pharmacy_id
  WHERE s.id = p_share_id
    AND ph.owner_id = auth.uid()
    AND ph.verification = 'verified'
    AND s.status IN ('shared', 'accepted', 'ready');
  IF NOT FOUND THEN RAISE EXCEPTION 'active verified pharmacy share required'; END IF;

  SELECT * INTO v_rx FROM public.prescriptions WHERE id = v_share.prescription_id;
  IF v_rx.status NOT IN ('active', 'pending') THEN
    RAISE EXCEPTION 'prescription is no longer active';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.prescription_items WHERE id = p_item_id AND prescription_id = v_rx.id) THEN
    RAISE EXCEPTION 'prescription item mismatch';
  END IF;

  INSERT INTO public.prescription_substitutions (
    share_id, prescription_id, prescription_item_id, pharmacy_id, doctor_id, patient_id, suggested_medicine_id, reason
  ) VALUES (
    v_share.id, v_rx.id, p_item_id, v_share.pharmacy_id, v_rx.doctor_id, v_rx.patient_id, p_suggested_medicine_id, trim(p_reason)
  )
  RETURNING * INTO v_sub;

  SELECT profile_id INTO v_doc_user FROM public.doctors WHERE id = v_rx.doctor_id;
  SELECT full_name INTO v_patient_name FROM public.profiles WHERE id = v_rx.patient_id;
  IF v_doc_user IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, type, title, body, data, priority)
    VALUES (
      v_doc_user,
      'pharmacy_substitution_request',
      'Pharmacy generic/alternative request for ' || COALESCE(v_patient_name, 'Patient'),
      left(trim(p_reason), 200),
      jsonb_build_object('substitution_id', v_sub.id, 'patient_id', v_rx.patient_id, 'route', '/app/doctor/patients'),
      'high'
    );
  END IF;

  RETURN v_sub;
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_prescription_substitution(
  p_sub_id uuid,
  p_approve boolean,
  p_note text DEFAULT NULL
) RETURNS public.prescription_substitutions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc_id uuid;
  v_sub public.prescription_substitutions%ROWTYPE;
  v_rx public.prescriptions%ROWTYPE;
  v_ph_owner uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT d.id INTO v_doc_id FROM public.doctors d
  WHERE d.profile_id = auth.uid() AND public.doctor_verification_eligible(d.id);
  IF v_doc_id IS NULL THEN RAISE EXCEPTION 'verified prescriber required'; END IF;

  SELECT * INTO v_sub FROM public.prescription_substitutions WHERE id = p_sub_id AND doctor_id = v_doc_id FOR UPDATE;
  IF NOT FOUND OR v_sub.status <> 'pending' THEN RAISE EXCEPTION 'pending substitution request not found'; END IF;

  SELECT * INTO v_rx FROM public.prescriptions WHERE id = v_sub.prescription_id;
  IF v_rx.status NOT IN ('active', 'pending') THEN
    RAISE EXCEPTION 'prescription is no longer active';
  END IF;

  IF p_approve THEN
    UPDATE public.prescription_items
    SET medicine_id = v_sub.suggested_medicine_id
    WHERE id = v_sub.prescription_item_id;
  END IF;

  UPDATE public.prescription_substitutions
  SET status = CASE WHEN p_approve THEN 'approved' ELSE 'declined' END,
      doctor_note = NULLIF(trim(COALESCE(p_note, '')), ''),
      updated_at = now()
  WHERE id = v_sub.id
  RETURNING * INTO v_sub;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    CASE WHEN p_approve THEN 'prescription_substitution.approved' ELSE 'prescription_substitution.declined' END,
    'prescription_substitutions',
    v_sub.id::text,
    jsonb_build_object('approved', p_approve, 'suggested_medicine_id', v_sub.suggested_medicine_id)
  );

  SELECT owner_id INTO v_ph_owner FROM public.pharmacies WHERE id = v_sub.pharmacy_id;
  IF v_ph_owner IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, type, title, body, data, priority)
    VALUES (
      v_ph_owner,
      'pharmacy_substitution_decision',
      'Prescriber ' || CASE WHEN p_approve THEN 'approved' ELSE 'declined' END || ' substitution',
      COALESCE(v_sub.doctor_note, 'Substitution decision recorded.'),
      jsonb_build_object('substitution_id', v_sub.id, 'route', '/app/pharmacy'),
      'high'
    );
  END IF;

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    v_sub.patient_id,
    'prescription_substitution_decision',
    'Prescription medication substitution ' || CASE WHEN p_approve THEN 'approved' ELSE 'declined' END,
    COALESCE(v_sub.doctor_note, 'Your prescribing doctor reviewed the pharmacy substitution request.'),
    jsonb_build_object('substitution_id', v_sub.id, 'route', '/app/records'),
    'normal'
  );

  RETURN v_sub;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_doctor_pending_substitutions()
RETURNS TABLE (
  id uuid,
  prescription_id uuid,
  patient_id uuid,
  patient_name text,
  pharmacy_name text,
  original_medicine text,
  suggested_medicine text,
  reason text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_doc_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT d.id INTO v_doc_id FROM public.doctors d
  WHERE d.profile_id = auth.uid() AND public.doctor_verification_eligible(d.id);
  IF v_doc_id IS NULL THEN RETURN; END IF;

  RETURN QUERY
  SELECT
    ps.id,
    ps.prescription_id,
    ps.patient_id,
    p.full_name,
    ph.name,
    orig_m.name,
    sugg_m.name,
    ps.reason,
    ps.created_at
  FROM public.prescription_substitutions ps
  JOIN public.profiles p ON p.id = ps.patient_id
  JOIN public.pharmacies ph ON ph.id = ps.pharmacy_id
  JOIN public.prescription_items pi ON pi.id = ps.prescription_item_id
  JOIN public.medicines orig_m ON orig_m.id = pi.medicine_id
  JOIN public.medicines sugg_m ON sugg_m.id = ps.suggested_medicine_id
  WHERE ps.doctor_id = v_doc_id
    AND ps.status = 'pending'
  ORDER BY ps.created_at DESC
  LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.get_doctor_pending_substitutions() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_doctor_pending_substitutions() TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_insurance_claim(
  p_reference_type text,
  p_reference_id uuid,
  p_notes text DEFAULT NULL
) RETURNS public.insurance_claims
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pp public.patient_profiles%ROWTYPE;
  v_amount numeric(10,2) := 0;
  v_claim public.insurance_claims%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT * INTO v_pp FROM public.patient_profiles WHERE profile_id = auth.uid();
  IF COALESCE(v_pp.insurance->>'provider', '') = '' OR COALESCE(v_pp.insurance->>'policy_no', '') = '' THEN
    RAISE EXCEPTION 'Save your insurance provider and policy number in Profile Settings first';
  END IF;

  IF p_reference_type = 'appointment' THEN
    SELECT COALESCE(a.amount_charged, d.consultation_fee, 0) INTO v_amount
    FROM public.appointments a JOIN public.doctors d ON d.id = a.doctor_id
    WHERE a.id = p_reference_id AND a.patient_id = auth.uid();
    IF NOT FOUND THEN RAISE EXCEPTION 'referenced billing item not found or not owned by caller'; END IF;
  ELSIF p_reference_type = 'lab_order' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.lab_orders o
      WHERE o.id = p_reference_id AND o.patient_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'referenced billing item not found or not owned by caller';
    END IF;
    SELECT COALESCE(SUM(t.price), 0) INTO v_amount
    FROM public.lab_orders o
    LEFT JOIN public.lab_order_items i ON i.order_id = o.id
    LEFT JOIN public.lab_tests t ON t.id = i.test_id
    WHERE o.id = p_reference_id AND o.patient_id = auth.uid();
  ELSIF p_reference_type = 'pharmacy_share' THEN
    SELECT COALESCE(s.dispensed_total, 0) INTO v_amount
    FROM public.prescription_pharmacy_shares s
    WHERE s.id = p_reference_id AND s.patient_id = auth.uid() AND s.status = 'fulfilled';
    IF NOT FOUND THEN RAISE EXCEPTION 'referenced fulfilled pharmacy receipt not found'; END IF;
  ELSIF p_reference_type = 'admission' THEN
    SELECT COALESCE(a.stay_fee_bdt, 0) INTO v_amount
    FROM public.admissions a WHERE a.id = p_reference_id AND a.patient_id = auth.uid();
    IF NOT FOUND THEN RAISE EXCEPTION 'referenced billing item not found or not owned by caller'; END IF;
  ELSE
    RAISE EXCEPTION 'unsupported reference type';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.insurance_claims
    WHERE reference_type = p_reference_type
      AND reference_id = p_reference_id
      AND status IN ('submitted', 'in_review', 'approved')
  ) THEN
    RAISE EXCEPTION 'an active insurance claim already exists for this item';
  END IF;

  INSERT INTO public.insurance_claims (
    patient_id, policy_provider, policy_no, reference_type, reference_id, claimed_amount_bdt, notes
  ) VALUES (
    auth.uid(), v_pp.insurance->>'provider', v_pp.insurance->>'policy_no', p_reference_type, p_reference_id, round(COALESCE(v_amount, 0), 2), NULLIF(trim(COALESCE(p_notes, '')), '')
  ) RETURNING * INTO v_claim;

  RETURN v_claim;
END;
$$;

-- Drop FOR ALL RLS regression on lab_orders / lab_order_items and restore strict SELECT policies
DROP POLICY IF EXISTS lab_orders_rw ON public.lab_orders;
DROP POLICY IF EXISTS lab_orders_read ON public.lab_orders;
CREATE POLICY lab_orders_read ON public.lab_orders
FOR SELECT USING (
  patient_id = auth.uid()
  OR public.is_admin()
  OR public.laboratory_staff_role(lab_id, auth.uid()) IS NOT NULL
  OR doctor_id = (SELECT id FROM public.doctors WHERE profile_id = auth.uid())
  OR (
    public.current_role() = 'doctor'
    AND public.is_treating_doctor(patient_id, (SELECT id FROM public.doctors WHERE profile_id = auth.uid()))
  )
);

DROP POLICY IF EXISTS lab_items_rw ON public.lab_order_items;
DROP POLICY IF EXISTS lab_items_read ON public.lab_order_items;
CREATE POLICY lab_items_read ON public.lab_order_items
FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.lab_orders o
    WHERE o.id = order_id AND (
      o.patient_id = auth.uid()
      OR public.is_admin()
      OR public.laboratory_staff_role(o.lab_id, auth.uid()) IS NOT NULL
      OR o.doctor_id = (SELECT id FROM public.doctors WHERE profile_id = auth.uid())
      OR (
        public.current_role() = 'doctor'
        AND public.is_treating_doctor(o.patient_id, (SELECT id FROM public.doctors WHERE profile_id = auth.uid()))
      )
    )
  )
);

DROP POLICY IF EXISTS lab_reports_read ON public.lab_reports;
CREATE POLICY lab_reports_read ON public.lab_reports
FOR SELECT USING (
  public.is_admin()
  OR EXISTS (
    SELECT 1
    FROM public.lab_orders o
    WHERE o.id = order_id
      AND (
        public.laboratory_staff_role(o.lab_id, auth.uid()) IS NOT NULL
        OR (
          public.current_role() = 'doctor'
          AND (
            o.doctor_id = (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
            OR public.is_treating_doctor(o.patient_id, (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid()))
          )
          AND is_current
          AND status IN ('verified', 'delivered')
        )
        OR (
          o.patient_id = auth.uid()
          AND is_current
          AND status = 'delivered'
        )
      )
  )
);

CREATE OR REPLACE FUNCTION public.authorize_lab_report_document(p_report_id uuid)
RETURNS TABLE (
  report_id uuid,
  report_code text,
  test_name text,
  patient_id uuid,
  doctor_id uuid,
  lab_id uuid,
  bucket text,
  path text,
  mime text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  report_row public.lab_reports;
  order_row public.lab_orders;
  test_name_value text;
  lab_verification verification_status;
  file_row public.files;
  lab_staff_role text;
  caller_doc_id uuid;
  allowed boolean := false;
BEGIN
  SELECT r INTO report_row FROM public.lab_reports r WHERE r.id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'laboratory report not found'; END IF;
  IF report_row.file_id IS NULL THEN RAISE EXCEPTION 'this laboratory report has no document'; END IF;

  SELECT o INTO order_row FROM public.lab_orders o WHERE o.id = report_row.order_id;
  SELECT l.verification INTO lab_verification FROM public.laboratories l WHERE l.id = order_row.lab_id;
  lab_staff_role := public.laboratory_staff_role(order_row.lab_id, auth.uid());
  SELECT d.id INTO caller_doc_id FROM public.doctors d WHERE d.profile_id = auth.uid();

  SELECT t.name INTO test_name_value FROM public.lab_tests t WHERE t.id = report_row.test_id;
  SELECT f INTO file_row FROM public.files f WHERE f.id = report_row.file_id;

  IF NOT FOUND OR file_row.bucket <> 'reports' OR file_row.purpose <> 'lab_report'
  THEN RAISE EXCEPTION 'laboratory document metadata is invalid'; END IF;

  allowed :=
       public.is_admin()
    OR (order_row.patient_id = auth.uid() AND report_row.status = 'delivered')
    OR (
      caller_doc_id IS NOT NULL
      AND public.doctor_verification_eligible(caller_doc_id)
      AND report_row.status IN ('verified', 'delivered')
      AND (
        order_row.doctor_id = caller_doc_id
        OR (report_row.status = 'delivered' AND public.is_treating_doctor(order_row.patient_id, caller_doc_id))
      )
    )
    OR (lab_staff_role IS NOT NULL AND lab_verification = 'verified');

  IF NOT allowed THEN RAISE EXCEPTION 'not authorized to open this laboratory document'; END IF;

  INSERT INTO public.clinical_document_access (report_id, file_id, actor_id, actor_role, access_type)
  VALUES (report_row.id, report_row.file_id, auth.uid(), COALESCE(public.current_role()::text, 'unknown'), 'view');

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(), 'clinical_document.viewed', 'lab_reports', report_row.id::text,
    jsonb_build_object('file_id', report_row.file_id, 'report_code', report_row.report_code)
  );

  RETURN QUERY
  SELECT report_row.id, report_row.report_code, test_name_value,
         order_row.patient_id, order_row.doctor_id, order_row.lab_id,
         file_row.bucket, file_row.path, file_row.mime;
END;
$$;

DROP FUNCTION IF EXISTS public.create_lab_report(uuid, uuid, jsonb, uuid);
CREATE OR REPLACE FUNCTION public.create_lab_report(
  p_order_id uuid,
  p_test_id uuid,
  p_result_json jsonb,
  p_file_id uuid DEFAULT NULL,
  p_is_critical boolean DEFAULT false
)
RETURNS public.lab_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  order_row public.lab_orders;
  item_row public.lab_order_items;
  staff_role text;
  lab_verification verification_status;
  report_row public.lab_reports;
  report_code_value text;
  file_row public.files;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT o INTO order_row FROM public.lab_orders o WHERE o.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'laboratory order not found'; END IF;

  staff_role := public.laboratory_staff_role(order_row.lab_id, auth.uid());
  SELECT l.verification INTO lab_verification FROM public.laboratories l WHERE l.id = order_row.lab_id;

  IF staff_role IS NULL AND NOT public.is_admin() THEN RAISE EXCEPTION 'laboratory access required'; END IF;
  IF lab_verification <> 'verified' AND NOT public.is_admin() THEN RAISE EXCEPTION 'verified laboratory required'; END IF;
  IF NOT public.lab_result_is_valid(p_result_json) THEN RAISE EXCEPTION 'invalid structured laboratory result'; END IF;

  SELECT * INTO item_row FROM public.lab_order_items WHERE order_id = p_order_id AND test_id = p_test_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'test is not part of this laboratory order'; END IF;
  IF item_row.sample_status <> 'analyzed' THEN RAISE EXCEPTION 'sample must be analyzed before a report can be created'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.lab_reports r
    WHERE r.order_id = p_order_id AND r.test_id = p_test_id AND r.status IN ('completed','verified','delivered')
  ) THEN
    RAISE EXCEPTION 'a report already exists for this laboratory test';
  END IF;

  IF p_file_id IS NOT NULL THEN
    SELECT * INTO file_row FROM public.files f WHERE f.id = p_file_id;
    IF NOT FOUND OR file_row.owner_id <> auth.uid() OR file_row.bucket <> 'reports' OR file_row.purpose <> 'lab_report' THEN
      RAISE EXCEPTION 'report file is not a valid laboratory document';
    END IF;
  END IF;

  LOOP
    report_code_value := 'LAB-' || upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 12));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.lab_reports WHERE report_code = report_code_value);
  END LOOP;

  INSERT INTO public.lab_reports (
    order_id, test_id, file_id, result_json, status,
    report_code, authored_by, version_no, is_current, is_critical_value
  ) VALUES (
    p_order_id, p_test_id, p_file_id, p_result_json, 'completed',
    report_code_value, auth.uid(), 1, true,
    COALESCE(p_is_critical, false) OR COALESCE(p_result_json->>'abnormal_flag', '') IN ('critical_low', 'critical_high')
  ) RETURNING * INTO report_row;

  IF NOT EXISTS (
    SELECT 1 FROM public.lab_order_items i
    WHERE i.order_id = p_order_id
      AND NOT EXISTS (
        SELECT 1 FROM public.lab_reports r
        WHERE r.order_id = p_order_id AND r.test_id = i.test_id
          AND r.status IN ('completed','verified','delivered') AND r.is_current
      )
  ) THEN
    UPDATE public.lab_orders SET status = 'completed', completed_at = now() WHERE id = p_order_id;
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(), 'lab_report.created', 'lab_reports', report_row.id::text,
    jsonb_build_object(
      'order_id', p_order_id, 'test_id', p_test_id, 'report_code', report_row.report_code,
      'version_no', report_row.version_no, 'is_critical_value', report_row.is_critical_value
    )
  );

  RETURN report_row;
END;
$$;

REVOKE ALL ON FUNCTION public.create_lab_report(uuid, uuid, jsonb, uuid, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.create_lab_report(uuid, uuid, jsonb, uuid, boolean) TO authenticated;

DROP FUNCTION IF EXISTS public.amend_lab_report(uuid, jsonb, uuid, text);
CREATE OR REPLACE FUNCTION public.amend_lab_report(
  p_report_id uuid,
  p_result_json jsonb,
  p_file_id uuid DEFAULT NULL,
  p_amendment_reason text DEFAULT '',
  p_is_critical boolean DEFAULT false
)
RETURNS public.lab_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  source_row public.lab_reports;
  order_row public.lab_orders;
  staff_role text;
  lab_verification verification_status;
  file_row public.files;
  new_report public.lab_reports;
  report_code_value text;
  reason text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT r INTO source_row FROM public.lab_reports r WHERE r.id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'laboratory report not found'; END IF;

  SELECT o INTO order_row FROM public.lab_orders o WHERE o.id = source_row.order_id FOR UPDATE;
  staff_role := public.laboratory_staff_role(order_row.lab_id, auth.uid());
  SELECT l.verification INTO lab_verification FROM public.laboratories l WHERE l.id = order_row.lab_id;

  IF NOT public.is_admin() AND staff_role NOT IN ('reviewer','manager') THEN RAISE EXCEPTION 'laboratory reviewer access required'; END IF;
  IF lab_verification <> 'verified' AND NOT public.is_admin() THEN RAISE EXCEPTION 'verified laboratory required'; END IF;
  IF NOT source_row.is_current THEN RAISE EXCEPTION 'only the current report can be amended'; END IF;
  IF source_row.status <> 'delivered' THEN RAISE EXCEPTION 'only delivered laboratory reports can be amended'; END IF;

  reason := trim(coalesce(p_amendment_reason, ''));
  IF char_length(reason) < 5 OR char_length(reason) > 2000 THEN RAISE EXCEPTION 'amendment reason must be between 5 and 2000 characters'; END IF;
  IF NOT public.lab_result_is_valid(p_result_json) THEN RAISE EXCEPTION 'invalid structured laboratory result'; END IF;
  IF source_row.file_id IS NOT NULL AND p_file_id IS NULL THEN RAISE EXCEPTION 'an amended report must include a replacement document'; END IF;

  IF p_file_id IS NOT NULL THEN
    SELECT * INTO file_row FROM public.files f WHERE f.id = p_file_id;
    IF NOT FOUND OR file_row.owner_id <> auth.uid() OR file_row.bucket <> 'reports' OR file_row.purpose <> 'lab_report' THEN
      RAISE EXCEPTION 'amendment file is not a valid laboratory document';
    END IF;
  END IF;

  LOOP
    report_code_value := 'LAB-' || upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 12));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.lab_reports WHERE report_code = report_code_value);
  END LOOP;

  INSERT INTO public.lab_reports (
    order_id, test_id, file_id, result_json, status, report_code,
    authored_by, version_no, is_current, supersedes_report_id, amendment_reason, is_critical_value
  ) VALUES (
    source_row.order_id, source_row.test_id, p_file_id, p_result_json, 'completed',
    report_code_value, auth.uid(), source_row.version_no + 1, false,
    source_row.id, reason,
    COALESCE(p_is_critical, false) OR COALESCE(p_result_json->>'abnormal_flag', '') IN ('critical_low', 'critical_high')
  ) RETURNING * INTO new_report;

  UPDATE public.lab_reports SET superseded_by_report_id = new_report.id WHERE id = source_row.id;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(), 'lab_report.amended', 'lab_reports', new_report.id::text,
    jsonb_build_object('source_report_id', source_row.id, 'version_no', new_report.version_no, 'is_critical_value', new_report.is_critical_value)
  );

  RETURN new_report;
END;
$$;

REVOKE ALL ON FUNCTION public.amend_lab_report(uuid, jsonb, uuid, text, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.amend_lab_report(uuid, jsonb, uuid, text, boolean) TO authenticated;

DROP FUNCTION IF EXISTS public.get_laboratory_report_archive(uuid);
CREATE OR REPLACE FUNCTION public.get_laboratory_report_archive(
  p_lab_id uuid
)
RETURNS TABLE (
  report_id uuid,
  order_id uuid,
  patient_name text,
  test_name text,
  report_code text,
  status report_status,
  version_no integer,
  is_current boolean,
  is_critical_value boolean,
  critical_notified_at timestamptz,
  result_json jsonb,
  file_id uuid,
  authored_by uuid,
  verified_by uuid,
  delivered_by uuid,
  amendment_reason text,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT public.is_admin() AND public.laboratory_staff_role(p_lab_id, auth.uid()) NOT IN ('reviewer','manager') THEN
    RAISE EXCEPTION 'laboratory reviewer access required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.laboratories l WHERE l.id = p_lab_id AND l.verification = 'verified') THEN
    RAISE EXCEPTION 'verified laboratory required';
  END IF;

  RETURN QUERY
  SELECT r.id, r.order_id, p.full_name, t.name, r.report_code, r.status,
         r.version_no, r.is_current, r.is_critical_value, r.critical_notified_at,
         r.result_json, r.file_id, r.authored_by, r.verified_by, r.delivered_by,
         r.amendment_reason, r.created_at
  FROM public.lab_reports r
  JOIN public.lab_orders o ON o.id = r.order_id
  JOIN public.profiles p ON p.id = o.patient_id
  LEFT JOIN public.lab_tests t ON t.id = r.test_id
  WHERE o.lab_id = p_lab_id
    AND (r.is_current OR r.status IN ('completed', 'verified'))
  ORDER BY r.created_at DESC
  LIMIT 200;
END;
$$;

REVOKE ALL ON FUNCTION public.get_laboratory_report_archive(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_laboratory_report_archive(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.deliver_lab_report(p_report_id uuid)
RETURNS public.lab_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  report_row public.lab_reports;
  order_row public.lab_orders;
  publisher_role text;
  lab_verification verification_status;
  previous_current_id uuid;
  v_prio public.notification_priority;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT r INTO report_row FROM public.lab_reports r WHERE r.id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'laboratory report not found'; END IF;

  SELECT o INTO order_row FROM public.lab_orders o WHERE o.id = report_row.order_id FOR UPDATE;
  publisher_role := public.laboratory_staff_role(order_row.lab_id, auth.uid());
  SELECT l.verification INTO lab_verification FROM public.laboratories l WHERE l.id = order_row.lab_id;

  IF NOT public.is_admin() AND publisher_role NOT IN ('reviewer','manager') THEN RAISE EXCEPTION 'laboratory reviewer access required'; END IF;
  IF lab_verification <> 'verified' AND NOT public.is_admin() THEN RAISE EXCEPTION 'verified laboratory required'; END IF;
  IF report_row.status <> 'verified' THEN RAISE EXCEPTION 'only verified reports can be delivered'; END IF;
  IF report_row.authored_by IS NOT NULL AND report_row.authored_by = auth.uid() THEN
    RAISE EXCEPTION 'report author cannot publish their own report';
  END IF;

  previous_current_id := report_row.supersedes_report_id;
  IF previous_current_id IS NOT NULL THEN
    UPDATE public.lab_reports SET is_current = false WHERE id = previous_current_id AND is_current = true;
  END IF;

  UPDATE public.lab_reports
  SET status = 'delivered',
      delivered_by = auth.uid(),
      delivered_at = now(),
      is_current = true,
      critical_notified_at = CASE WHEN is_critical_value THEN COALESCE(critical_notified_at, now()) ELSE critical_notified_at END
  WHERE id = report_row.id
  RETURNING * INTO report_row;

  IF previous_current_id IS NOT NULL THEN
    UPDATE public.lab_orders SET status = 'delivered' WHERE id = report_row.order_id;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.lab_order_items i
      WHERE i.order_id = report_row.order_id
        AND NOT EXISTS (
          SELECT 1 FROM public.lab_reports r
          WHERE r.order_id = report_row.order_id AND r.test_id = i.test_id
            AND r.status = 'delivered' AND r.is_current
        )
    ) THEN
      UPDATE public.lab_orders SET status = 'delivered' WHERE id = report_row.order_id;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(), 'lab_report.delivered', 'lab_reports', report_row.id::text,
    jsonb_build_object('order_id', report_row.order_id, 'test_id', report_row.test_id, 'version_no', report_row.version_no, 'is_critical_value', report_row.is_critical_value)
  );

  v_prio := CASE WHEN report_row.is_critical_value THEN 'critical'::notification_priority ELSE 'high'::notification_priority END;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  SELECT o.patient_id,
         'lab_report.delivered',
         CASE WHEN report_row.is_critical_value THEN 'CRITICAL laboratory report available'
              WHEN report_row.version_no > 1 THEN 'Corrected laboratory report available'
              ELSE 'Laboratory report available' END,
         CASE WHEN report_row.is_critical_value THEN 'Critical panic value flagged. Contact your physician promptly and open Medical Records.'
              WHEN report_row.version_no > 1 THEN 'A corrected, independently verified laboratory report is now available in Medical Records.'
              ELSE 'Your verified laboratory report is now available in Medical Records.' END,
         jsonb_build_object('lab_report_id', report_row.id, 'lab_order_id', o.id, 'version_no', report_row.version_no, 'is_critical', report_row.is_critical_value, 'route', '/app/records'),
         v_prio
  FROM public.lab_orders o WHERE o.id = report_row.order_id;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  SELECT d.profile_id,
         'lab_report.delivered',
         CASE WHEN report_row.is_critical_value THEN 'CRITICAL PANIC LAB VALUE'
              WHEN report_row.version_no > 1 THEN 'Corrected laboratory report delivered'
              ELSE 'Laboratory report delivered' END,
         CASE WHEN report_row.is_critical_value THEN 'A critical/panic laboratory value was published for your patient. Review immediately.'
              WHEN report_row.version_no > 1 THEN 'A corrected, independently verified laboratory report is now available for this patient.'
              ELSE 'A verified laboratory report is now available for the patient.' END,
         jsonb_build_object('lab_report_id', report_row.id, 'lab_order_id', o.id, 'version_no', report_row.version_no, 'is_critical', report_row.is_critical_value, 'route', '/app/doctor/patients'),
         CASE WHEN report_row.is_critical_value THEN 'critical'::notification_priority ELSE 'normal'::notification_priority END
  FROM public.lab_orders o
  JOIN public.doctors d ON d.id = o.doctor_id
  WHERE o.id = report_row.order_id;

  RETURN report_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_lab_report_history(
  p_report_id uuid
)
RETURNS TABLE (
  report_id uuid,
  report_code text,
  version_no integer,
  status report_status,
  is_current boolean,
  result_json jsonb,
  file_id uuid,
  amendment_reason text,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  source_order public.lab_orders;
  is_lab_or_admin boolean := false;
  caller_doc_id uuid;
  allowed boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT o.* INTO source_order
  FROM public.lab_reports r
  JOIN public.lab_orders o ON o.id = r.order_id
  WHERE r.id = p_report_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'laboratory report not found'; END IF;

  is_lab_or_admin := public.is_admin() OR public.laboratory_staff_role(source_order.lab_id, auth.uid()) IS NOT NULL;
  SELECT d.id INTO caller_doc_id FROM public.doctors d WHERE d.profile_id = auth.uid();

  allowed := is_lab_or_admin
    OR source_order.patient_id = auth.uid()
    OR (caller_doc_id IS NOT NULL AND (source_order.doctor_id = caller_doc_id OR public.is_treating_doctor(source_order.patient_id, caller_doc_id)));

  IF NOT allowed THEN RAISE EXCEPTION 'not authorized to view laboratory report history'; END IF;

  RETURN QUERY
  WITH RECURSIVE lineage AS (
    SELECT r.* FROM public.lab_reports r WHERE r.id = p_report_id
    UNION ALL
    SELECT parent.* FROM public.lab_reports parent JOIN lineage child ON child.supersedes_report_id = parent.id
  ),
  descendants AS (
    SELECT r.* FROM public.lab_reports r WHERE r.id = p_report_id
    UNION ALL
    SELECT child.* FROM public.lab_reports child JOIN descendants parent ON child.supersedes_report_id = parent.id
  )
  SELECT x.id, x.report_code, x.version_no, x.status, x.is_current,
         x.result_json, x.file_id, x.amendment_reason, x.created_at
  FROM (
    SELECT * FROM lineage
    UNION
    SELECT * FROM descendants d_row
    WHERE is_lab_or_admin OR d_row.status IN ('verified', 'delivered')
  ) x
  ORDER BY x.version_no;
END;
$$;

DROP FUNCTION IF EXISTS public.get_hospital_all_lab_orders(uuid);
CREATE OR REPLACE FUNCTION public.get_hospital_all_lab_orders(p_hospital_id uuid)
RETURNS TABLE (
  order_id uuid,
  appointment_id uuid,
  admission_id uuid,
  patient_id uuid,
  patient_name text,
  doctor_id uuid,
  doctor_name text,
  lab_id uuid,
  lab_name text,
  priority urgency_level,
  order_status report_status,
  booked_at timestamptz,
  test_id uuid,
  test_code text,
  test_name text,
  sample_status sample_status,
  specimen_barcode text,
  sample_rejection_reason text,
  collected_at timestamptz,
  report_id uuid,
  report_status report_status,
  report_code text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT public.is_admin()
     AND NOT EXISTS (SELECT 1 FROM public.hospitals h WHERE h.id = p_hospital_id AND h.owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'hospital access required';
  END IF;

  RETURN QUERY
  WITH latest_reports AS (
    SELECT DISTINCT ON (r.order_id, r.test_id)
      r.id, r.order_id, r.test_id, r.status, r.report_code, r.created_at
    FROM public.lab_reports r
    WHERE r.is_current = true
    ORDER BY r.order_id, r.test_id, r.version_no DESC, r.created_at DESC
  )
  SELECT
    o.id, o.appointment_id, o.admission_id, o.patient_id, p.full_name,
    o.doctor_id, dp.full_name,
    o.lab_id, l.name, o.priority, o.status, o.booked_at,
    i.test_id, t.code, t.name, i.sample_status, i.specimen_barcode, i.sample_rejection_reason, i.collected_at,
    lr.id, lr.status,
    CASE WHEN lr.status IN ('verified', 'delivered') THEN lr.report_code ELSE NULL END
  FROM public.lab_orders o
  LEFT JOIN public.appointments a ON a.id = o.appointment_id
  JOIN public.profiles p ON p.id = o.patient_id
  LEFT JOIN public.doctors d ON d.id = o.doctor_id
  LEFT JOIN public.profiles dp ON dp.id = d.profile_id
  JOIN public.laboratories l ON l.id = o.lab_id
  JOIN public.lab_order_items i ON i.order_id = o.id
  JOIN public.lab_tests t ON t.id = i.test_id
  LEFT JOIN latest_reports lr ON lr.order_id = o.id AND lr.test_id = i.test_id
  WHERE o.hospital_id = p_hospital_id OR a.hospital_id = p_hospital_id
  ORDER BY o.booked_at DESC, p.full_name, t.name
  LIMIT 500;
END;
$$;

REVOKE ALL ON FUNCTION public.get_hospital_all_lab_orders(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_hospital_all_lab_orders(uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.get_laboratory_worklist(uuid);
CREATE OR REPLACE FUNCTION public.get_laboratory_worklist(p_lab_id uuid)
RETURNS TABLE (
  order_id uuid,
  appointment_id uuid,
  patient_id uuid,
  patient_name text,
  doctor_id uuid,
  doctor_name text,
  hospital_name text,
  priority urgency_level,
  order_status report_status,
  booked_at timestamptz,
  accepted_at timestamptz,
  collection_type text,
  collection_address text,
  collection_window text,
  item_id uuid,
  test_id uuid,
  test_code text,
  test_name text,
  sample_status sample_status,
  specimen_barcode text,
  sample_rejection_reason text,
  sample_rejected_at timestamptz,
  collected_at timestamptz,
  report_id uuid,
  report_status report_status,
  report_code text,
  report_file_id uuid,
  report_authored_by uuid,
  report_version_no integer,
  report_is_current boolean,
  is_critical_value boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE caller_role text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  caller_role := public.laboratory_staff_role(p_lab_id, auth.uid());
  IF caller_role IS NULL THEN RAISE EXCEPTION 'laboratory workspace access required'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.laboratories l WHERE l.id = p_lab_id AND l.verification = 'verified') THEN
    RAISE EXCEPTION 'verified laboratory required';
  END IF;

  RETURN QUERY
  WITH latest_reports AS (
    SELECT DISTINCT ON (r.order_id, r.test_id)
      r.id, r.order_id, r.test_id, r.status, r.report_code,
      r.file_id, r.authored_by, r.version_no, r.is_current, r.is_critical_value, r.created_at
    FROM public.lab_reports r
    WHERE r.is_current
    ORDER BY r.order_id, r.test_id, r.version_no DESC, r.created_at DESC
  )
  SELECT
    o.id, o.appointment_id, o.patient_id, p.full_name,
    o.doctor_id, dp.full_name, COALESCE(h_ord.name, h_apt.name),
    o.priority, o.status, o.booked_at, o.accepted_at,
    o.collection_type, o.collection_address, o.collection_window,
    i.id, i.test_id, t.code, t.name, i.sample_status, i.specimen_barcode,
    i.sample_rejection_reason, i.sample_rejected_at, i.collected_at,
    lr.id, lr.status, lr.report_code, lr.file_id, lr.authored_by,
    lr.version_no, lr.is_current, COALESCE(lr.is_critical_value, false)
  FROM public.lab_orders o
  JOIN public.profiles p ON p.id = o.patient_id
  LEFT JOIN public.doctors d ON d.id = o.doctor_id
  LEFT JOIN public.profiles dp ON dp.id = d.profile_id
  LEFT JOIN public.appointments a ON a.id = o.appointment_id
  LEFT JOIN public.hospitals h_ord ON h_ord.id = o.hospital_id
  LEFT JOIN public.hospitals h_apt ON h_apt.id = a.hospital_id
  JOIN public.lab_order_items i ON i.order_id = o.id
  JOIN public.lab_tests t ON t.id = i.test_id
  LEFT JOIN latest_reports lr ON lr.order_id = o.id AND lr.test_id = i.test_id
  WHERE o.lab_id = p_lab_id
    AND o.status <> 'delivered'
  ORDER BY o.booked_at DESC, p.full_name, t.name
  LIMIT 500;
END;
$$;

REVOKE ALL ON FUNCTION public.get_laboratory_worklist(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_laboratory_worklist(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.reject_lab_sample(
  p_item_id uuid,
  p_reason text
) RETURNS public.lab_order_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.lab_order_items%ROWTYPE;
  v_ord public.lab_orders%ROWTYPE;
  v_lab_ver verification_status;
  v_doc_user uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT i.* INTO v_item FROM public.lab_order_items i WHERE i.id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lab order item not found'; END IF;

  SELECT * INTO v_ord FROM public.lab_orders WHERE id = v_item.order_id;
  SELECT verification INTO v_lab_ver FROM public.laboratories WHERE id = v_ord.lab_id;
  IF NOT public.is_admin() AND (public.laboratory_staff_role(v_ord.lab_id, auth.uid()) IS NULL OR v_lab_ver <> 'verified') THEN
    RAISE EXCEPTION 'verified laboratory staff access required';
  END IF;

  UPDATE public.lab_order_items
  SET sample_rejection_reason = trim(p_reason),
      sample_rejected_at = now(),
      sample_status = 'ordered',
      collected_at = NULL,
      specimen_barcode = COALESCE(specimen_barcode, 'RECOLL-' || UPPER(LEFT(replace(gen_random_uuid()::text, '-', ''), 6)))
  WHERE id = v_item.id
  RETURNING * INTO v_item;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'lab_sample.rejected', 'lab_order_items', v_item.id::text, jsonb_build_object('reason', trim(p_reason), 'order_id', v_ord.id));

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    v_ord.patient_id, 'lab_sample_rejected', 'Laboratory sample re-collection needed',
    left(trim(p_reason), 200), jsonb_build_object('order_id', v_ord.id, 'route', '/app/records'), 'high'
  );

  IF v_ord.doctor_id IS NOT NULL THEN
    SELECT profile_id INTO v_doc_user FROM public.doctors WHERE id = v_ord.doctor_id;
    IF v_doc_user IS NOT NULL THEN
      INSERT INTO public.notifications(user_id, type, title, body, data, priority)
      VALUES (
        v_doc_user, 'lab_sample_rejected', 'Specimen rejected by laboratory',
        left(trim(p_reason), 200), jsonb_build_object('order_id', v_ord.id, 'route', '/app/doctor/patients'), 'high'
      );
    END IF;
  END IF;

  RETURN v_item;
END;
$$;

CREATE OR REPLACE FUNCTION public.advance_lab_sample(p_item_id uuid)
RETURNS public.lab_order_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  item_row public.lab_order_items;
  order_row public.lab_orders;
  next_status sample_status;
  lab_verification verification_status;
BEGIN
  SELECT i INTO item_row FROM public.lab_order_items i WHERE i.id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'laboratory sample item not found'; END IF;
  SELECT o INTO order_row FROM public.lab_orders o WHERE o.id = item_row.order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'laboratory order not found'; END IF;
  SELECT l.verification INTO lab_verification FROM public.laboratories l WHERE l.id = order_row.lab_id;

  IF public.laboratory_staff_role(order_row.lab_id, auth.uid()) IS NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'laboratory access required';
  END IF;
  IF lab_verification <> 'verified' AND NOT public.is_admin() THEN RAISE EXCEPTION 'verified laboratory required'; END IF;
  IF order_row.status = 'pending' THEN RAISE EXCEPTION 'accept the laboratory order before processing samples'; END IF;

  next_status := CASE item_row.sample_status
    WHEN 'ordered' THEN 'collected'::sample_status
    WHEN 'collected' THEN 'in_transit'::sample_status
    WHEN 'in_transit' THEN 'received'::sample_status
    WHEN 'received' THEN 'processing'::sample_status
    WHEN 'processing' THEN 'analyzed'::sample_status
    ELSE NULL
  END;
  IF next_status IS NULL THEN RAISE EXCEPTION 'sample is already at the terminal analyzed state'; END IF;

  UPDATE public.lab_order_items
  SET sample_status = next_status,
      collected_at = CASE WHEN next_status = 'collected' THEN now() ELSE collected_at END,
      sample_rejection_reason = CASE WHEN next_status = 'collected' THEN NULL ELSE sample_rejection_reason END,
      sample_rejected_at = CASE WHEN next_status = 'collected' THEN NULL ELSE sample_rejected_at END
  WHERE id = item_row.id
  RETURNING * INTO item_row;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(), 'lab_sample.advanced', 'lab_order_items', item_row.id::text,
    jsonb_build_object('order_id', order_row.id, 'test_id', item_row.test_id, 'sample_status', item_row.sample_status)
  );

  RETURN item_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_lab_order_for_encounter(
  p_appointment_id uuid,
  p_lab_id uuid,
  p_priority urgency_level DEFAULT 'standard',
  p_test_ids uuid[] DEFAULT '{}'
) RETURNS public.lab_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_doctor uuid;
  appt public.appointments;
  lab public.laboratories;
  order_row public.lab_orders;
  test_id uuid;
  unique_tests uuid[];
  matched_count int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT id INTO caller_doctor FROM public.doctors
  WHERE profile_id = auth.uid() AND public.doctor_verification_eligible(id);
  IF caller_doctor IS NULL THEN RAISE EXCEPTION 'verified doctor required'; END IF;

  SELECT ARRAY(SELECT DISTINCT t FROM unnest(COALESCE(p_test_ids, '{}'::uuid[])) AS t) INTO unique_tests;
  IF COALESCE(array_length(unique_tests, 1), 0) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'select between 1 and 20 laboratory tests';
  END IF;

  SELECT * INTO appt FROM public.appointments
  WHERE id = p_appointment_id AND doctor_id = caller_doctor AND status IN ('checked_in', 'in_progress');
  IF NOT FOUND THEN RAISE EXCEPTION 'active clinical encounter not found'; END IF;

  SELECT * INTO lab FROM public.laboratories WHERE id = p_lab_id AND verification = 'verified';
  IF NOT FOUND THEN RAISE EXCEPTION 'laboratory is unavailable'; END IF;

  SELECT count(DISTINCT t.id) INTO matched_count FROM public.lab_tests t WHERE t.id = ANY(unique_tests);
  IF matched_count <> array_length(unique_tests, 1) THEN
    RAISE EXCEPTION 'one or more selected laboratory tests are invalid';
  END IF;

  INSERT INTO public.lab_orders (patient_id, doctor_id, appointment_id, lab_id, hospital_id, priority, status)
  VALUES (appt.patient_id, caller_doctor, appt.id, lab.id, appt.hospital_id, COALESCE(p_priority, 'standard'), 'pending')
  RETURNING * INTO order_row;

  FOREACH test_id IN ARRAY unique_tests LOOP
    INSERT INTO public.lab_order_items (order_id, test_id, specimen_barcode)
    VALUES (order_row.id, test_id, 'ACC-' || UPPER(LEFT(replace(gen_random_uuid()::text, '-', ''), 8)));
  END LOOP;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES
    (appt.patient_id, 'lab_order.created', 'New laboratory order', 'Your doctor placed a laboratory order.', jsonb_build_object('lab_order_id', order_row.id, 'appointment_id', appt.id, 'route', '/app/records'), 'normal'),
    (lab.owner_id, 'lab_order.new', 'New laboratory order', 'A doctor has placed a new laboratory order.', jsonb_build_object('lab_order_id', order_row.id, 'appointment_id', appt.id, 'route', '/app/laboratory'), 'high');

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(), 'lab_order.created', 'lab_orders', order_row.id::text,
    jsonb_build_object('appointment_id', appt.id, 'patient_id', appt.patient_id, 'doctor_id', caller_doctor, 'lab_id', lab.id, 'test_count', array_length(unique_tests, 1))
  );

  RETURN order_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_lab_order_for_inpatient(
  p_admission_id uuid,
  p_lab_id uuid,
  p_priority urgency_level,
  p_test_ids uuid[]
) RETURNS public.lab_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_adm public.admissions%ROWTYPE;
  v_lab public.laboratories%ROWTYPE;
  v_doc_id uuid;
  v_ord public.lab_orders%ROWTYPE;
  v_tid uuid;
  v_unique_tests uuid[];
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT d.id INTO v_doc_id FROM public.doctors d WHERE d.profile_id = auth.uid() AND public.doctor_verification_eligible(d.id);
  SELECT * INTO v_adm FROM public.admissions WHERE id = p_admission_id AND status = 'admitted';
  IF NOT FOUND THEN RAISE EXCEPTION 'active admission not found'; END IF;

  IF NOT public.is_admin()
     AND NOT EXISTS (SELECT 1 FROM public.hospitals h WHERE h.id = v_adm.hospital_id AND h.owner_id = auth.uid() AND h.verification = 'verified')
     AND (v_doc_id IS NULL OR v_adm.doctor_id IS DISTINCT FROM v_doc_id) THEN
    RAISE EXCEPTION 'inpatient order authorization required';
  END IF;

  SELECT * INTO v_lab FROM public.laboratories WHERE id = p_lab_id AND verification = 'verified';
  IF NOT FOUND THEN RAISE EXCEPTION 'verified laboratory required'; END IF;

  SELECT ARRAY(SELECT DISTINCT t FROM unnest(COALESCE(p_test_ids, '{}'::uuid[])) AS t) INTO v_unique_tests;
  IF COALESCE(array_length(v_unique_tests, 1), 0) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'select between 1 and 20 laboratory tests';
  END IF;

  INSERT INTO public.lab_orders (patient_id, doctor_id, lab_id, hospital_id, admission_id, priority, status)
  VALUES (v_adm.patient_id, v_adm.doctor_id, v_lab.id, v_adm.hospital_id, v_adm.id, COALESCE(p_priority, 'standard'), 'pending')
  RETURNING * INTO v_ord;

  FOREACH v_tid IN ARRAY v_unique_tests LOOP
    INSERT INTO public.lab_order_items (order_id, test_id, specimen_barcode)
    VALUES (v_ord.id, v_tid, 'ACC-' || UPPER(LEFT(replace(gen_random_uuid()::text, '-', ''), 8)));
  END LOOP;

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES
    (v_lab.owner_id, 'lab_order.new', 'New inpatient laboratory order', 'An inpatient diagnostic order was placed.', jsonb_build_object('lab_order_id', v_ord.id, 'route', '/app/laboratory'), 'high'),
    (v_adm.patient_id, 'lab_order.created', 'Inpatient laboratory order placed', 'Your care team ordered diagnostic tests.', jsonb_build_object('lab_order_id', v_ord.id, 'route', '/app/records'), 'normal');

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'lab_order.inpatient_created', 'lab_orders', v_ord.id::text, jsonb_build_object('admission_id', v_adm.id, 'lab_id', v_lab.id));

  RETURN v_ord;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_citizen_lab_order(
  p_lab_id uuid,
  p_test_ids uuid[],
  p_collection_type text DEFAULT 'walk_in',
  p_collection_address text DEFAULT NULL,
  p_collection_window text DEFAULT NULL,
  p_priority urgency_level DEFAULT 'standard'
) RETURNS public.lab_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lab public.laboratories%ROWTYPE;
  v_ord public.lab_orders%ROWTYPE;
  v_tid uuid;
  v_unique_tests uuid[];
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT ARRAY(SELECT DISTINCT t FROM unnest(COALESCE(p_test_ids, '{}'::uuid[])) AS t) INTO v_unique_tests;
  IF COALESCE(array_length(v_unique_tests, 1), 0) = 0 THEN
    RAISE EXCEPTION 'at least one laboratory test must be selected';
  END IF;
  IF p_collection_type NOT IN ('walk_in', 'home_collection') THEN
    RAISE EXCEPTION 'invalid collection type';
  END IF;
  IF p_collection_type = 'home_collection' AND NULLIF(trim(COALESCE(p_collection_address, '')), '') IS NULL THEN
    RAISE EXCEPTION 'collection address required for home sample collection';
  END IF;

  SELECT * INTO v_lab FROM public.laboratories WHERE id = p_lab_id AND verification = 'verified';
  IF NOT FOUND THEN RAISE EXCEPTION 'verified laboratory required'; END IF;

  INSERT INTO public.lab_orders (
    patient_id, doctor_id, lab_id, hospital_id, priority, status, collection_type, collection_address, collection_window
  ) VALUES (
    auth.uid(), NULL, v_lab.id, v_lab.hospital_id, COALESCE(p_priority, 'standard'), 'pending',
    p_collection_type, NULLIF(trim(COALESCE(p_collection_address, '')), ''), NULLIF(trim(COALESCE(p_collection_window, '')), '')
  ) RETURNING * INTO v_ord;

  FOREACH v_tid IN ARRAY v_unique_tests LOOP
    IF NOT EXISTS (SELECT 1 FROM public.lab_tests WHERE id = v_tid) THEN
      RAISE EXCEPTION 'unknown lab test';
    END IF;
    INSERT INTO public.lab_order_items (order_id, test_id, specimen_barcode)
    VALUES (v_ord.id, v_tid, 'ACC-' || UPPER(LEFT(replace(gen_random_uuid()::text, '-', ''), 8)));
  END LOOP;

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    v_lab.owner_id,
    'lab_order_created',
    'New citizen diagnostic booking',
    CASE WHEN p_collection_type = 'home_collection' THEN 'Home collection requested at ' || left(trim(p_collection_address), 120)
         ELSE 'Walk-in laboratory order booked.' END,
    jsonb_build_object('order_id', v_ord.id, 'route', '/app/laboratory'),
    'high'
  );

  RETURN v_ord;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_laboratory_member_by_dhi(
  p_laboratory_id uuid,
  p_digital_health_id text,
  p_staff_role text DEFAULT 'technologist'
)
RETURNS public.laboratory_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_role text;
  target_id uuid;
  member_row public.laboratory_members;
BEGIN
  caller_role := public.laboratory_staff_role(p_laboratory_id, auth.uid());
  IF caller_role IS NULL OR caller_role <> 'manager' THEN
    RAISE EXCEPTION 'laboratory manager access required';
  END IF;

  IF p_staff_role NOT IN ('technologist','reviewer','manager') THEN
    RAISE EXCEPTION 'invalid laboratory staff role';
  END IF;

  SELECT p.id INTO target_id
  FROM public.profiles p
  WHERE upper(p.digital_health_id) = upper(trim(p_digital_health_id))
    AND p.role = 'laboratory'
  LIMIT 1;

  IF target_id IS NULL THEN
    RAISE EXCEPTION 'no laboratory account found for this Digital Health ID';
  END IF;
  IF target_id = auth.uid() THEN
    RAISE EXCEPTION 'the laboratory owner is already a manager';
  END IF;

  INSERT INTO public.laboratory_members (laboratory_id, profile_id, staff_role, active, added_by)
  VALUES (p_laboratory_id, target_id, p_staff_role, true, auth.uid())
  ON CONFLICT (laboratory_id, profile_id)
  DO UPDATE SET staff_role = EXCLUDED.staff_role, active = true, updated_at = now()
  RETURNING * INTO member_row;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'laboratory_member.added', 'laboratory_members', member_row.id::text, jsonb_build_object('laboratory_id', p_laboratory_id, 'profile_id', target_id, 'staff_role', p_staff_role));

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (target_id, 'laboratory.staff_added', 'You were added to a laboratory workspace', 'You can now access this verified laboratory''s operational workspace.', jsonb_build_object('laboratory_id', p_laboratory_id, 'staff_role', p_staff_role, 'route', '/app/laboratory'), 'normal');

  RETURN member_row;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Blood Network Fixes
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS blood_donors_self_insert ON public.blood_donors;
CREATE POLICY blood_donors_self_insert ON public.blood_donors
FOR INSERT WITH CHECK (profile_id = auth.uid());

DROP POLICY IF EXISTS blood_inv_read ON public.blood_inventory;
CREATE POLICY blood_inv_read ON public.blood_inventory
FOR SELECT USING (
  public.is_admin()
  OR EXISTS (
    SELECT 1 FROM public.blood_banks b
    WHERE b.id = bank_id AND (b.verification = 'verified' OR b.owner_id = auth.uid())
  )
);

CREATE OR REPLACE FUNCTION public.refresh_my_blood_donor_eligibility()
RETURNS public.blood_donors
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_donor public.blood_donors%ROWTYPE;
  v_dhi text;
  v_blocked boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT * INTO v_donor FROM public.blood_donors WHERE profile_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'blood donor profile not found'; END IF;

  SELECT digital_health_id INTO v_dhi FROM public.profiles WHERE id = auth.uid();

  IF v_donor.last_donation_at IS NOT NULL AND v_donor.last_donation_at > (current_date - interval '4 months')::date THEN
    v_blocked := true;
  END IF;

  IF v_dhi IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.blood_donor_deferrals df
    WHERE upper(df.donor_dhi) = upper(v_dhi)
      AND (df.deferral_type = 'permanent' OR df.eligible_after IS NULL OR df.eligible_after > current_date)
  ) THEN
    v_blocked := true;
  END IF;

  IF NOT v_blocked AND NOT v_donor.is_eligible THEN
    UPDATE public.blood_donors SET is_eligible = true WHERE id = v_donor.id RETURNING * INTO v_donor;
  END IF;

  RETURN v_donor;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_my_blood_donor_eligibility() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.refresh_my_blood_donor_eligibility() TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_blood_broadcast_response(
  p_response_id uuid
)
RETURNS public.blood_broadcast_responses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  response_row public.blood_broadcast_responses;
  request_row public.blood_requests;
  donor public.blood_donors;
  hospital_row public.hospitals;
  committed_units bigint := 0;
  updated_row public.blood_broadcast_responses;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT br.* INTO response_row FROM public.blood_broadcast_responses br WHERE br.id = p_response_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'broadcast donor response not found'; END IF;

  SELECT r.* INTO request_row FROM public.blood_requests r WHERE r.id = response_row.request_id FOR UPDATE;
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.hospitals h WHERE h.id = request_row.hospital_id AND h.owner_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'hospital access required';
  END IF;

  IF response_row.status <> 'queued' THEN
    RAISE EXCEPTION 'only queued donor responses can be confirmed';
  END IF;

  IF request_row.status NOT IN ('open', 'partially_fulfilled') THEN
    RAISE EXCEPTION 'blood request is no longer open';
  END IF;

  IF request_row.broadcast_expires_at IS NOT NULL AND request_row.broadcast_expires_at <= now() THEN
    RAISE EXCEPTION 'blood broadcast has expired';
  END IF;

  SELECT d.* INTO donor FROM public.blood_donors d WHERE d.id = response_row.donor_id FOR UPDATE;
  IF NOT FOUND OR NOT donor.is_eligible OR NOT donor.is_available THEN
    RAISE EXCEPTION 'donor is no longer eligible and available';
  END IF;

  SELECT COALESCE(sum(br.units), 0)::bigint INTO committed_units
  FROM public.blood_broadcast_responses br
  WHERE br.request_id = request_row.id AND br.status = 'confirmed' AND br.id <> response_row.id;

  IF request_row.units_fulfilled::bigint + committed_units + response_row.units > request_row.units::bigint THEN
    RAISE EXCEPTION 'requested units are already committed';
  END IF;

  UPDATE public.blood_broadcast_responses
  SET status = 'confirmed', confirmed_at = now(), confirmed_by = auth.uid(), updated_at = now()
  WHERE id = response_row.id
  RETURNING * INTO updated_row;

  SELECT h.* INTO hospital_row FROM public.hospitals h WHERE h.id = request_row.hospital_id;

  INSERT INTO public.notifications(user_id, type, title, body, priority, data)
  VALUES (
    donor.profile_id,
    'blood_broadcast.confirmed',
    'Blood donation confirmed by hospital',
    COALESCE(hospital_row.name, 'Hospital') || ' confirmed your ' || request_row.blood_group || ' blood donation slot. Please proceed to the blood bank/hospital.',
    'high',
    jsonb_build_object('blood_request_id', request_row.id, 'response_id', updated_row.id, 'route', '/app/blood-network')
  );

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'blood_broadcast.confirmed', 'blood_broadcast_responses', updated_row.id::text, jsonb_build_object('request_id', request_row.id, 'donor_id', donor.id, 'units', updated_row.units));

  RETURN updated_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_hospital_blood_request(p_request_id uuid)
RETURNS public.blood_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE r public.blood_requests%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT r0.* INTO r
  FROM public.blood_requests r0
  LEFT JOIN public.hospitals h ON h.id = r0.hospital_id
  WHERE r0.id = p_request_id
    AND (r0.requester_id = auth.uid() OR h.owner_id = auth.uid() OR public.is_admin())
  FOR UPDATE;
  IF NOT FOUND THEN raise exception 'blood request not found'; end if;
  IF r.status NOT IN ('open', 'partially_fulfilled') THEN raise exception 'request is no longer cancellable'; end if;

  UPDATE public.blood_requests SET status = 'cancelled', broadcast_closed_at = COALESCE(broadcast_closed_at, now())
  WHERE id = r.id RETURNING * INTO r;

  UPDATE public.blood_broadcast_responses
  SET status = 'released', updated_at = now()
  WHERE request_id = r.id AND status IN ('queued', 'confirmed');

  UPDATE public.blood_donor_offers
  SET status = 'cancelled'
  WHERE request_id = r.id AND status IN ('offered', 'accepted');

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES(auth.uid(), 'blood_request.hospital_cancelled', 'blood_requests', r.id::text, jsonb_build_object('status', 'cancelled'));

  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_blood_donation(
  p_offer_id uuid,
  p_bank_id uuid,
  p_units int DEFAULT 1
)
RETURNS public.blood_donations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  o public.blood_donor_offers;
  d public.blood_donors;
  r public.blood_requests;
  result public.blood_donations;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.blood_banks b
    WHERE b.id = p_bank_id AND (b.owner_id = auth.uid() OR public.is_admin())
      AND (b.verification = 'verified' OR public.is_admin())
  ) THEN
    RAISE EXCEPTION 'authorized blood bank required';
  END IF;

  SELECT * INTO o FROM public.blood_donor_offers WHERE id = p_offer_id AND status = 'accepted' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'accepted donor offer not found'; END IF;

  SELECT * INTO d FROM public.blood_donors WHERE id = o.donor_id FOR UPDATE;
  SELECT * INTO r FROM public.blood_requests WHERE id = o.request_id FOR UPDATE;

  IF p_units < 1 OR p_units > o.units THEN RAISE EXCEPTION 'invalid donation units'; END IF;
  IF p_units > (r.units - r.units_fulfilled) THEN RAISE EXCEPTION 'donation exceeds remaining request'; END IF;

  INSERT INTO public.blood_donations(donor_id, bank_id, offer_id, donated_at, units)
  VALUES (d.id, p_bank_id, p_offer_id, current_date, p_units)
  RETURNING * INTO result;

  UPDATE public.blood_donor_offers SET status = 'fulfilled', fulfilled_at = now() WHERE id = o.id;
  UPDATE public.blood_donors
  SET last_donation_at = current_date, donation_count = donation_count + 1, is_available = false, is_eligible = false
  WHERE id = d.id;

  UPDATE public.blood_requests
  SET units_fulfilled = units_fulfilled + p_units,
      status = CASE WHEN units_fulfilled + p_units >= units THEN 'fulfilled'::request_status ELSE 'partially_fulfilled'::request_status END
  WHERE id = r.id
  RETURNING * INTO r;

  IF r.status = 'fulfilled' THEN
    PERFORM public.release_excess_blood_broadcast_commitments(r.id);
  END IF;

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_blood_bank_offers(p_bank_id uuid)
RETURNS TABLE (
  offer_id uuid,
  request_id uuid,
  donor_id uuid,
  donor_name text,
  donor_blood_group blood_group,
  units int,
  status text,
  created_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    o.id, o.request_id, o.donor_id, p.full_name, d.blood_group, o.units, o.status, o.created_at
  FROM public.blood_donor_offers o
  JOIN public.blood_donors d ON d.id = o.donor_id
  JOIN public.profiles p ON p.id = d.profile_id
  JOIN public.blood_requests r ON r.id = o.request_id
  JOIN public.blood_banks b ON b.id = p_bank_id
  WHERE (b.owner_id = auth.uid() AND b.verification = 'verified' AND r.requester_id = b.owner_id)
     OR public.is_admin()
  ORDER BY o.created_at DESC;
$$;

-- ---------------------------------------------------------------------------
-- 5. Organ Network Fixes
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.update_organ_consent(uuid, consent_status, uuid);
DROP FUNCTION IF EXISTS public.register_organ_donor_pledge(blood_group, organ_type[], jsonb);

CREATE OR REPLACE FUNCTION public.withdraw_organ_consent(
  p_donor_id uuid
) RETURNS public.organ_donors
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  previous consent_status;
  result public.organ_donors;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT consent INTO previous FROM public.organ_donors WHERE id = p_donor_id AND profile_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'donor record not found'; END IF;

  UPDATE public.organ_donors
  SET consent = 'withdrawn', status = 'inactive'
  WHERE id = p_donor_id
  RETURNING * INTO result;

  INSERT INTO public.organ_consent_events(donor_id, actor_id, from_status, to_status, event_type)
  VALUES (p_donor_id, auth.uid(), previous, 'withdrawn', 'withdrawn');

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_organ_donor_pledge(
  p_blood_group blood_group,
  p_organs organ_type[],
  p_hla jsonb DEFAULT '[]'::jsonb,
  p_age int DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_medical_eligibility text DEFAULT NULL,
  p_consent_file_id uuid DEFAULT NULL
) RETURNS public.organ_donors
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing public.organ_donors;
  result public.organ_donors;
  prof public.profiles;
  changed boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_organs IS NULL OR COALESCE(array_length(p_organs, 1), 0) = 0 THEN
    RAISE EXCEPTION 'at least one organ must be selected';
  END IF;

  SELECT * INTO prof FROM public.profiles WHERE id = auth.uid();
  SELECT * INTO existing FROM public.organ_donors WHERE profile_id = auth.uid() FOR UPDATE;

  IF FOUND THEN
    changed :=
      existing.consent = 'withdrawn'
      OR existing.blood_group IS DISTINCT FROM p_blood_group
      OR existing.organs IS DISTINCT FROM p_organs
      OR existing.hla IS DISTINCT FROM COALESCE(p_hla, '[]'::jsonb)
      OR (p_consent_file_id IS NOT NULL AND existing.consent_file_id IS DISTINCT FROM p_consent_file_id)
      OR (NULLIF(trim(COALESCE(p_medical_eligibility, '')), '') IS NOT NULL
          AND existing.medical_eligibility IS DISTINCT FROM NULLIF(trim(p_medical_eligibility), ''));

    UPDATE public.organ_donors
    SET blood_group = p_blood_group,
        organs = p_organs,
        hla = COALESCE(p_hla, '[]'::jsonb),
        age = COALESCE(p_age, existing.age),
        city = COALESCE(NULLIF(trim(p_city), ''), existing.city, prof.city),
        lat = COALESCE(existing.lat, prof.lat),
        lng = COALESCE(existing.lng, prof.lng),
        medical_eligibility = COALESCE(NULLIF(trim(p_medical_eligibility), ''), existing.medical_eligibility),
        consent_file_id = COALESCE(p_consent_file_id, existing.consent_file_id),
        status = 'active',
        consent = CASE WHEN changed THEN 'pending'::consent_status ELSE existing.consent END
    WHERE id = existing.id
    RETURNING * INTO result;

    IF changed THEN
      INSERT INTO public.organ_consent_events(
        donor_id, actor_id, from_status, to_status, event_type, evidence_file_id, notes
      ) VALUES (
        result.id, auth.uid(), existing.consent, 'pending',
        CASE WHEN existing.consent = 'withdrawn' THEN 'pledged' ELSE 'amended' END,
        result.consent_file_id,
        'Citizen updated organ donation pledge; registry review required.'
      );
    END IF;
  ELSE
    INSERT INTO public.organ_donors(
      profile_id, blood_group, organs, hla, age, city, lat, lng,
      medical_eligibility, consent_file_id, consent, status
    ) VALUES (
      auth.uid(), p_blood_group, p_organs, COALESCE(p_hla, '[]'::jsonb),
      p_age, COALESCE(NULLIF(trim(p_city), ''), prof.city), prof.lat, prof.lng,
      NULLIF(trim(p_medical_eligibility), ''), p_consent_file_id,
      'pending', 'active'
    )
    RETURNING * INTO result;

    INSERT INTO public.organ_consent_events(
      donor_id, actor_id, from_status, to_status, event_type, evidence_file_id
    ) VALUES (result.id, auth.uid(), NULL, 'pending', 'pledged', result.consent_file_id);
  END IF;

  RETURN result;
END;
$$;

DROP FUNCTION IF EXISTS public.register_organ_recipient(
  public.blood_group, public.organ_type, public.urgency_level, jsonb, int, text, text, uuid, text, uuid
);
CREATE OR REPLACE FUNCTION public.register_organ_recipient(
  p_blood_group public.blood_group,
  p_organ_needed public.organ_type,
  p_urgency public.urgency_level DEFAULT 'standard',
  p_hla jsonb DEFAULT '[]'::jsonb,
  p_age int DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_diagnosis text DEFAULT NULL,
  p_hospital_id uuid DEFAULT NULL,
  p_digital_health_id text DEFAULT NULL,
  p_profile_id uuid DEFAULT NULL,
  p_meld_score int DEFAULT NULL
)
RETURNS public.organ_recipients
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role public.app_role;
  v_target_profile_id uuid;
  v_hospital_id uuid := p_hospital_id;
  v_result public.organ_recipients%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  v_role := public.current_role();
  IF v_role NOT IN ('organ_authority', 'hospital', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'authorized clinical coordinator or organ authority access required';
  END IF;

  IF p_meld_score IS NOT NULL AND (p_meld_score < 6 OR p_meld_score > 40) THEN
    RAISE EXCEPTION 'MELD score must be between 6 and 40';
  END IF;

  IF p_profile_id IS NOT NULL THEN
    SELECT id INTO v_target_profile_id FROM public.profiles WHERE id = p_profile_id;
  ELSIF nullif(trim(coalesce(p_digital_health_id, '')), '') IS NOT NULL THEN
    SELECT id INTO v_target_profile_id FROM public.profiles WHERE upper(digital_health_id) = upper(trim(p_digital_health_id));
  ELSE
    RAISE EXCEPTION 'patient digital health ID or profile ID is required';
  END IF;

  IF v_target_profile_id IS NULL THEN RAISE EXCEPTION 'recipient patient profile not found'; END IF;

  IF v_role = 'hospital' THEN
    SELECT h.id INTO v_hospital_id
    FROM public.hospitals h
    WHERE h.owner_id = auth.uid() AND h.verification = 'verified'
      AND (p_hospital_id IS NULL OR h.id = p_hospital_id)
    LIMIT 1;
    IF v_hospital_id IS NULL THEN RAISE EXCEPTION 'verified hospital ownership required'; END IF;
  END IF;

  INSERT INTO public.organ_recipients (
    profile_id, hospital_id, blood_group, hla, organ_needed, urgency, diagnosis, age, city, meld_score, status
  ) VALUES (
    v_target_profile_id, v_hospital_id, p_blood_group, COALESCE(p_hla, '[]'::jsonb), p_organ_needed, p_urgency,
    nullif(trim(coalesce(p_diagnosis, '')), ''), p_age, nullif(trim(coalesce(p_city, '')), ''), p_meld_score, 'waiting'
  ) RETURNING * INTO v_result;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(), 'organ_recipient.registered', 'organ_recipients', v_result.id::text,
    jsonb_build_object('recipient_profile_id', v_target_profile_id, 'organ_needed', v_result.organ_needed, 'urgency', v_result.urgency, 'meld_score', v_result.meld_score)
  );

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.register_organ_recipient(
  public.blood_group, public.organ_type, public.urgency_level, jsonb, int, text, text, uuid, text, uuid, int
) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.register_organ_recipient(
  public.blood_group, public.organ_type, public.urgency_level, jsonb, int, text, text, uuid, text, uuid, int
) TO authenticated;

CREATE OR REPLACE FUNCTION public.review_organ_match(
  p_match_id uuid,
  p_approve boolean,
  p_notes text
) RETURNS public.organ_matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  m public.organ_matches%rowtype;
  r public.organ_recipients%rowtype;
  result public.organ_matches%rowtype;
  v_hosp_owner uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_match_id IS NULL OR nullif(trim(p_notes), '') IS NULL THEN
    RAISE EXCEPTION 'match and review notes are required';
  END IF;

  SELECT * INTO m FROM public.organ_matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organ match not found'; END IF;

  SELECT * INTO r FROM public.organ_recipients WHERE id = m.recipient_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'recipient not found'; END IF;

  IF public.current_role() NOT IN ('organ_authority','admin','super_admin','hospital') THEN
    RAISE EXCEPTION 'organ match review access required';
  END IF;

  IF public.current_role() = 'hospital'
     AND NOT EXISTS (
       SELECT 1 FROM public.hospitals h
       WHERE h.id = r.hospital_id AND h.owner_id = auth.uid() AND h.verification = 'verified'
     ) THEN
    RAISE EXCEPTION 'verified hospital may only review its own recipient matches';
  END IF;

  IF m.status NOT IN ('proposed','under_review') THEN
    RAISE EXCEPTION 'match is no longer awaiting review';
  END IF;

  UPDATE public.organ_matches
  SET status = CASE WHEN p_approve THEN 'accepted'::public.match_status ELSE 'rejected'::public.match_status END,
      notes = trim(p_notes),
      reviewed_by = auth.uid(),
      reviewed_at = now()
  WHERE id = m.id
  RETURNING * INTO result;

  IF p_approve THEN
    UPDATE public.organ_recipients SET status = 'matched' WHERE id = r.id AND status = 'waiting';
    IF r.hospital_id IS NOT NULL THEN
      SELECT owner_id INTO v_hosp_owner FROM public.hospitals WHERE id = r.hospital_id;
      IF v_hosp_owner IS NOT NULL THEN
        INSERT INTO public.notifications(user_id, type, title, body, data, priority)
        VALUES (v_hosp_owner, 'organ_match.accepted', 'Organ match accepted', 'An organ match was approved for your recipient. Proceed to transplant scheduling.', jsonb_build_object('match_id', result.id, 'route', '/app/organ'), 'critical');
      END IF;
    END IF;
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    CASE WHEN p_approve THEN 'organ_match.accepted' ELSE 'organ_match.rejected' END,
    'organ_matches',
    result.id::text,
    jsonb_build_object('recipient_id', result.recipient_id, 'donor_id', result.donor_id, 'organ', result.organ, 'status', result.status)
  );

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_organ_transit(
  p_match_id uuid,
  p_stage text,
  p_procured_at timestamptz DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS public.organ_matches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_m public.organ_matches%ROWTYPE;
  v_r public.organ_recipients%ROWTYPE;
  v_limit int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF public.current_role() NOT IN ('organ_authority', 'hospital', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'organ coordinator or hospital authority required';
  END IF;

  SELECT * INTO v_m FROM public.organ_matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organ match not found'; END IF;
  IF v_m.status NOT IN ('accepted', 'transplanted') THEN
    RAISE EXCEPTION 'custody transit tracking is only permitted for accepted matches';
  END IF;

  SELECT * INTO v_r FROM public.organ_recipients WHERE id = v_m.recipient_id;
  IF public.current_role() = 'hospital'
     AND NOT EXISTS (
       SELECT 1 FROM public.hospitals h
       WHERE h.id = v_r.hospital_id AND h.owner_id = auth.uid() AND h.verification = 'verified'
     ) THEN
    RAISE EXCEPTION 'verified recipient hospital ownership required';
  END IF;

  v_limit := CASE
    WHEN v_m.organ IN ('heart', 'lung') THEN 6
    WHEN v_m.organ = 'liver' THEN 12
    WHEN v_m.organ = 'pancreas' THEN 18
    ELSE 30
  END;

  UPDATE public.organ_matches
  SET transit_stage = p_stage,
      procured_at = COALESCE(p_procured_at, procured_at, CASE WHEN p_stage = 'procured' THEN now() ELSE NULL END),
      cold_ischemia_limit_hours = v_limit,
      transit_notes = COALESCE(NULLIF(trim(COALESCE(p_notes, '')), ''), transit_notes)
  WHERE id = p_match_id
  RETURNING * INTO v_m;

  RETURN v_m;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_transplant_schedule(
  p_match_id uuid,
  p_hospital_id uuid,
  p_scheduled_at timestamptz
) RETURNS public.transplant_schedules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  m public.organ_matches%rowtype;
  r public.organ_recipients%rowtype;
  result public.transplant_schedules%rowtype;
BEGIN
  IF auth.uid() IS NULL OR p_match_id is null OR p_hospital_id IS NULL THEN
    RAISE EXCEPTION 'match and hospital are required';
  END IF;
  IF p_scheduled_at <= now() THEN RAISE EXCEPTION 'transplant schedule must be in the future'; END IF;

  SELECT * INTO m FROM public.organ_matches WHERE id = p_match_id;
  IF NOT FOUND OR m.status <> 'accepted' THEN RAISE EXCEPTION 'an accepted organ match is required'; END IF;

  IF EXISTS (SELECT 1 FROM public.transplant_schedules WHERE match_id = p_match_id AND status = 'scheduled') THEN
    RAISE EXCEPTION 'an active transplant schedule already exists for this match';
  END IF;

  SELECT * INTO r FROM public.organ_recipients WHERE id = m.recipient_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'recipient not found'; END IF;
  IF r.hospital_id IS NOT NULL AND r.hospital_id <> p_hospital_id THEN
    RAISE EXCEPTION 'schedule hospital must match the recipient hospital';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.hospitals h WHERE h.id = p_hospital_id AND h.verification = 'verified') THEN
    RAISE EXCEPTION 'verified hospital required';
  END IF;

  IF NOT (
    public.is_admin()
    OR public.current_role() = 'organ_authority'
    OR EXISTS (SELECT 1 FROM public.hospitals h WHERE h.id = p_hospital_id AND h.owner_id = auth.uid() AND h.verification = 'verified')
  ) THEN
    RAISE EXCEPTION 'hospital scheduling access required';
  END IF;

  INSERT INTO public.transplant_schedules(match_id, hospital_id, scheduled_at, status)
  VALUES (p_match_id, p_hospital_id, p_scheduled_at, 'scheduled')
  RETURNING * INTO result;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES(auth.uid(), 'transplant_schedule.created', 'transplant_schedules', result.id::text,
    jsonb_build_object('match_id', result.match_id, 'hospital_id', result.hospital_id, 'scheduled_at', result.scheduled_at));

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_transplant_schedule(
  p_schedule_id uuid,
  p_status text,
  p_outcome_notes text DEFAULT NULL
) RETURNS public.transplant_schedules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.transplant_schedules%rowtype;
  m public.organ_matches%rowtype;
  result public.transplant_schedules%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_status NOT IN ('scheduled','completed','cancelled') THEN RAISE EXCEPTION 'invalid transplant schedule status'; END IF;

  SELECT * INTO s FROM public.transplant_schedules WHERE id = p_schedule_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transplant schedule not found'; END IF;

  IF public.current_role() NOT IN ('organ_authority','admin','super_admin')
     AND NOT EXISTS (
       SELECT 1 FROM public.hospitals h
       WHERE h.id = s.hospital_id AND h.owner_id = auth.uid() AND h.verification = 'verified'
     ) THEN
    RAISE EXCEPTION 'transplant schedule access required';
  END IF;

  IF s.status = 'cancelled' AND p_status <> 'cancelled' THEN RAISE EXCEPTION 'cancelled schedules cannot be reopened'; END IF;
  IF s.status = 'completed' AND p_status <> 'completed' THEN RAISE EXCEPTION 'completed schedules cannot be reopened'; END IF;

  UPDATE public.transplant_schedules
  SET status = p_status,
      outcome_notes = CASE WHEN nullif(trim(p_outcome_notes), '') IS NOT NULL THEN trim(p_outcome_notes) ELSE outcome_notes END
  WHERE id = s.id
  RETURNING * INTO result;

  IF p_status = 'completed' THEN
    SELECT * INTO m FROM public.organ_matches WHERE id = s.match_id FOR UPDATE;
    IF FOUND THEN
      UPDATE public.organ_matches
      SET status = 'transplanted', transit_stage = 'transplanted'
      WHERE id = m.id AND status = 'accepted';

      UPDATE public.organ_recipients
      SET status = 'transplanted'
      WHERE id = m.recipient_id AND status IN ('waiting', 'matched');
    END IF;
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES(auth.uid(), 'transplant_schedule.updated', 'transplant_schedules', result.id::text,
    jsonb_build_object('status', result.status, 'outcome_notes', result.outcome_notes));

  RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Emergency, Ambulance & Multi-Agency Fixes
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.trigger_emergency_sos(double precision, double precision, text, text);

CREATE OR REPLACE FUNCTION public.get_emergency_medical_id(p_emergency_id uuid)
RETURNS TABLE (
  emergency_id uuid,
  digital_health_id text,
  full_name text,
  blood_group public.blood_group,
  gender public.gender_type,
  allergies text[],
  chronic_conditions text[],
  emergency_contacts jsonb,
  silent_mode boolean,
  emergency_notes text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_e public.emergencies%ROWTYPE;
  v_role text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT * INTO v_e FROM public.emergencies WHERE id = p_emergency_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'emergency not found'; END IF;

  v_role := public.current_role()::text;
  IF NOT (
    v_e.reporter_id = auth.uid()
    OR public.is_admin()
    OR v_role = 'emergency_operator'
    OR EXISTS (
      SELECT 1 FROM public.ambulances a
      WHERE a.id = v_e.assigned_ambulance_id AND a.driver_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.emergency_dispatches ed
      WHERE ed.emergency_id = v_e.id AND ed.driver_id = auth.uid() AND ed.status IN ('offered', 'accepted')
    )
    OR EXISTS (
      SELECT 1 FROM public.emergency_agency_dispatches ad
      JOIN public.emergency_agency_members m ON m.agency_id = ad.agency_id AND m.is_active = true
      WHERE ad.emergency_id = v_e.id AND m.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.hospitals h
      WHERE h.id = v_e.assigned_hospital_id AND h.owner_id = auth.uid()
    )
  ) THEN
    RAISE EXCEPTION 'medical ID authorization denied for this emergency';
  END IF;

  RETURN QUERY
  SELECT
    v_e.id, p.digital_health_id, p.full_name, p.blood_group, p.gender,
    COALESCE(pp.allergies, '{}'::text[]),
    COALESCE(pp.chronic_conditions, '{}'::text[]),
    COALESCE(p.emergency_contacts, '[]'::jsonb),
    v_e.silent_mode, v_e.emergency_notes
  FROM public.profiles p
  LEFT JOIN public.patient_profiles pp ON pp.profile_id = p.id
  WHERE p.id = v_e.reporter_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_my_emergency(
  p_emergency_id uuid,
  p_reason text DEFAULT NULL
) RETURNS public.emergencies
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_e public.emergencies%ROWTYPE;
  v_amb_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT * INTO v_e FROM public.emergencies WHERE id = p_emergency_id AND reporter_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'emergency not found'; END IF;
  IF v_e.status <> 'active' THEN
    RAISE EXCEPTION 'Cannot cancel once a responder unit has been dispatched; contact operator';
  END IF;

  FOR v_amb_id IN
    UPDATE public.emergency_dispatches
    SET status = 'cancelled', responded_at = COALESCE(responded_at, now())
    WHERE emergency_id = v_e.id AND status = 'offered'
    RETURNING ambulance_id
  LOOP
    UPDATE public.ambulances SET status = 'available', updated_at = now()
    WHERE id = v_amb_id AND status = 'dispatched';
  END LOOP;

  UPDATE public.emergencies
  SET status = 'cancelled',
      updated_at = now(),
      log = COALESCE(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'reporter_cancelled', 'reason', p_reason, 'by', auth.uid()))
  WHERE id = v_e.id
  RETURNING * INTO v_e;

  RETURN v_e;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_emergency_dispatch(
  p_dispatch_id uuid
) RETURNS public.emergencies
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d public.emergency_dispatches;
  e public.emergencies;
  a public.ambulances;
BEGIN
  IF public.current_role() <> 'ambulance_driver' THEN
    RAISE EXCEPTION 'Only ambulance drivers can accept dispatches';
  END IF;

  SELECT * INTO d FROM public.emergency_dispatches WHERE id = p_dispatch_id;
  IF NOT FOUND OR d.driver_id <> auth.uid() THEN RAISE EXCEPTION 'Dispatch not found'; END IF;
  IF d.status <> 'offered' THEN RAISE EXCEPTION 'Dispatch is no longer available'; END IF;

  SELECT * INTO e FROM public.emergencies WHERE id = d.emergency_id FOR UPDATE;
  SELECT * INTO d FROM public.emergency_dispatches WHERE id = p_dispatch_id FOR UPDATE;
  SELECT * INTO a FROM public.ambulances WHERE id = d.ambulance_id FOR UPDATE;

  IF e.status <> 'active' THEN RAISE EXCEPTION 'Emergency is no longer awaiting dispatch'; END IF;
  IF a.driver_id <> auth.uid() OR a.status <> 'dispatched' THEN
    RAISE EXCEPTION 'Ambulance is no longer reserved for this dispatch';
  END IF;

  UPDATE public.emergency_dispatches SET status = 'accepted', responded_at = now(), accepted_at = now() WHERE id = d.id;

  UPDATE public.emergencies
  SET status = 'dispatched',
      assigned_ambulance_id = a.id,
      assigned_hospital_id = COALESCE(assigned_hospital_id, a.hospital_id),
      updated_at = now(),
      log = COALESCE(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'dispatch_accepted', 'by', auth.uid()))
  WHERE id = e.id;

  UPDATE public.ambulances SET status = 'busy', updated_at = now() WHERE id = a.id;

  INSERT INTO public.notifications(user_id, type, title, body, priority, data)
  VALUES (
    e.reporter_id, 'emergency_dispatch', 'Ambulance accepted your SOS',
    'A responder has accepted the emergency dispatch. Stay where you are if it is safe.',
    'critical', jsonb_build_object('emergency_id', e.id, 'route', '/app/emergency')
  );

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, old_data, new_data)
  VALUES (
    auth.uid(), 'emergency_dispatch.accepted', 'emergency_dispatches', d.id,
    jsonb_build_object('status', 'offered'),
    jsonb_build_object('status', 'accepted', 'emergency_id', e.id, 'ambulance_id', a.id)
  );

  SELECT * INTO e FROM public.emergencies WHERE id = e.id;
  RETURN e;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_emergency_ambulance(
  p_emergency_id uuid,
  p_ambulance_id uuid DEFAULT NULL
) RETURNS public.emergency_dispatches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  e public.emergencies%rowtype;
  amb public.ambulances%rowtype;
  hosp public.hospitals%rowtype;
  existing public.emergency_dispatches%rowtype;
  op_city text;
  distance numeric(8,2);
  result public.emergency_dispatches%rowtype;
BEGIN
  IF auth.uid() IS NULL OR public.current_role() NOT IN ('emergency_operator', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'Forbidden: dispatch authority required';
  END IF;

  IF p_ambulance_id IS NULL THEN
    RETURN public.dispatch_nearest_ambulance(p_emergency_id);
  END IF;

  SELECT * INTO e FROM public.emergencies WHERE id = p_emergency_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Emergency not found'; END IF;

  SELECT city INTO op_city FROM public.profiles WHERE id = auth.uid();
  IF public.current_role() = 'emergency_operator'
     AND op_city IS NOT NULL AND e.city IS NOT NULL AND lower(trim(op_city)) <> lower(trim(e.city)) THEN
    RAISE EXCEPTION 'Emergency is outside your dispatch region';
  END IF;

  IF e.status <> 'active' THEN RAISE EXCEPTION 'Emergency is not awaiting initial dispatch'; END IF;
  IF e.type NOT IN ('medical', 'accident', 'other') THEN
    RAISE EXCEPTION 'This emergency type requires a connected non-ambulance agency';
  END IF;

  SELECT d.* INTO existing FROM public.emergency_dispatches d
  WHERE d.emergency_id = e.id AND d.status IN ('offered', 'accepted')
  ORDER BY d.offered_at DESC LIMIT 1 FOR UPDATE;

  IF existing.id IS NOT NULL THEN
    IF existing.status = 'offered' AND existing.offered_at <= now() - interval '30 seconds' THEN
      UPDATE public.emergency_dispatches SET status = 'cancelled', responded_at = COALESCE(responded_at, now()) WHERE id = existing.id;
      UPDATE public.ambulances SET status = 'available', updated_at = now() WHERE id = existing.ambulance_id AND status = 'dispatched';
    ELSE
      RAISE EXCEPTION 'An ambulance is already assigned or awaiting acknowledgement';
    END IF;
  END IF;

  SELECT * INTO amb FROM public.ambulances WHERE id = p_ambulance_id AND status = 'available' AND driver_id IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Selected ambulance is not available for dispatch'; END IF;

  IF amb.hospital_id IS NOT NULL THEN
    SELECT * INTO hosp FROM public.hospitals WHERE id = amb.hospital_id;
    IF hosp.verification IS DISTINCT FROM 'verified' THEN
      RAISE EXCEPTION 'Ambulance host hospital is not verified';
    END IF;
  END IF;

  IF COALESCE(amb.current_lat, hosp.lat) IS NOT NULL AND COALESCE(amb.current_lng, hosp.lng) IS NOT NULL THEN
    distance := round((
      6371.0 * 2.0 * asin(sqrt(
        power(sin(radians((COALESCE(amb.current_lat, hosp.lat) - e.lat) / 2.0)), 2)
        + cos(radians(e.lat)) * cos(radians(COALESCE(amb.current_lat, hosp.lat)))
          * power(sin(radians((COALESCE(amb.current_lng, hosp.lng) - e.lng) / 2.0)), 2)
      ))
    )::numeric, 2);
  END IF;

  INSERT INTO public.emergency_dispatches (emergency_id, ambulance_id, operator_id, driver_id, status, distance_km)
  VALUES (e.id, amb.id, auth.uid(), amb.driver_id, 'offered', distance)
  RETURNING * INTO result;

  UPDATE public.ambulances SET status = 'dispatched', updated_at = now() WHERE id = amb.id;
  UPDATE public.emergencies
  SET updated_at = now(),
      log = COALESCE(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'dispatch_offered', 'by', auth.uid(), 'ambulance_id', amb.id))
  WHERE id = e.id;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (amb.driver_id, 'emergency_dispatch', 'Emergency dispatch offer', 'Respond to ' || e.type || ' emergency SOS', jsonb_build_object('emergency_id', e.id, 'dispatch_id', result.id, 'ambulance_id', amb.id, 'route', '/app/ambulance'), 'critical');

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'emergency_dispatch.offered', 'emergency_dispatches', result.id::text, jsonb_build_object('emergency_id', e.id, 'ambulance_id', amb.id, 'distance_km', distance));

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_nearest_ambulance(
  p_emergency_id uuid
) RETURNS public.emergency_dispatches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  e public.emergencies;
  candidate public.ambulances;
  hospital_row public.hospitals;
  op_city text;
  distance numeric(8,2);
  existing public.emergency_dispatches;
  result public.emergency_dispatches;
BEGIN
  IF public.current_role() NOT IN ('emergency_operator','admin','super_admin') THEN
    RAISE EXCEPTION 'Unauthorized emergency dispatch access';
  END IF;

  SELECT * INTO e FROM public.emergencies WHERE id = p_emergency_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Emergency not found'; END IF;

  SELECT city INTO op_city FROM public.profiles WHERE id = auth.uid();
  IF public.current_role() = 'emergency_operator'
     AND op_city IS NOT NULL AND e.city IS NOT NULL AND lower(trim(op_city)) <> lower(trim(e.city)) THEN
    RAISE EXCEPTION 'Emergency is outside your dispatch region';
  END IF;

  IF e.status <> 'active' THEN RAISE EXCEPTION 'Emergency is not awaiting initial dispatch'; END IF;
  IF e.type NOT IN ('medical','accident','other') THEN
    RAISE EXCEPTION 'This emergency type requires a connected non-ambulance agency';
  END IF;

  SELECT d.* INTO existing FROM public.emergency_dispatches d
  WHERE d.emergency_id = e.id AND d.status IN ('offered','accepted')
  ORDER BY d.offered_at DESC LIMIT 1 FOR UPDATE;

  IF existing.id IS NOT NULL THEN
    IF existing.status = 'offered' AND existing.offered_at <= now() - interval '30 seconds' THEN
      UPDATE public.emergency_dispatches SET status = 'cancelled', responded_at = COALESCE(responded_at, now()) WHERE id = existing.id;
      UPDATE public.ambulances SET status = 'available', updated_at = now() WHERE id = existing.ambulance_id AND status = 'dispatched';
    ELSE
      RAISE EXCEPTION 'An ambulance is already assigned or awaiting acknowledgement';
    END IF;
  END IF;

  SELECT a.* INTO candidate
  FROM public.ambulances a
  LEFT JOIN public.hospitals h ON h.id = a.hospital_id
  WHERE a.status = 'available' AND a.driver_id IS NOT NULL
    AND (h.id IS NULL OR h.verification = 'verified')
    AND (e.city IS NULL OR lower(trim(COALESCE(h.city, ''))) = lower(trim(e.city)) OR a.current_lat IS NOT NULL)
  ORDER BY
    CASE WHEN COALESCE(a.current_lat, h.lat) IS NULL OR COALESCE(a.current_lng, h.lng) IS NULL THEN 1 ELSE 0 END,
    CASE WHEN COALESCE(a.current_lat, h.lat) IS NULL OR COALESCE(a.current_lng, h.lng) IS NULL THEN NULL
    ELSE 6371.0 * 2.0 * asin(sqrt(
      power(sin(radians((COALESCE(a.current_lat, h.lat) - e.lat) / 2.0)), 2)
      + cos(radians(e.lat)) * cos(radians(COALESCE(a.current_lat, h.lat)))
        * power(sin(radians((COALESCE(a.current_lng, h.lng) - e.lng) / 2.0)), 2)
    )) END ASC,
    a.updated_at DESC
  FOR UPDATE OF a SKIP LOCKED
  LIMIT 1;

  IF NOT FOUND THEN RAISE EXCEPTION 'No available ambulance in the dispatch region'; END IF;

  SELECT * INTO hospital_row FROM public.hospitals WHERE id = candidate.hospital_id;
  IF COALESCE(candidate.current_lat, hospital_row.lat) IS NOT NULL AND COALESCE(candidate.current_lng, hospital_row.lng) IS NOT NULL THEN
    distance := (
      6371.0 * 2.0 * asin(sqrt(
        power(sin(radians((COALESCE(candidate.current_lat, hospital_row.lat) - e.lat) / 2.0)), 2)
        + cos(radians(e.lat)) * cos(radians(COALESCE(candidate.current_lat, hospital_row.lat)))
          * power(sin(radians((COALESCE(candidate.current_lng, hospital_row.lng) - e.lng) / 2.0)), 2)
      ))
    )::numeric(8,2);
  END IF;

  UPDATE public.ambulances SET status = 'dispatched', updated_at = now() WHERE id = candidate.id AND status = 'available';
  IF NOT FOUND THEN RAISE EXCEPTION 'Ambulance was claimed by another dispatcher'; END IF;

  INSERT INTO public.emergency_dispatches (emergency_id, ambulance_id, operator_id, driver_id, status, distance_km)
  VALUES (e.id, candidate.id, auth.uid(), candidate.driver_id, 'offered', distance)
  RETURNING * INTO result;

  UPDATE public.emergencies
  SET updated_at = now(),
      log = COALESCE(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'dispatch_offered', 'by', auth.uid(), 'ambulance_id', candidate.id))
  WHERE id = e.id;

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (candidate.driver_id, 'emergency_dispatch', 'Emergency dispatch offer', 'Respond to ' || e.type || ' emergency SOS', jsonb_build_object('emergency_id', e.id, 'dispatch_id', result.id, 'ambulance_id', candidate.id, 'route', '/app/ambulance'), 'critical');

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, old_data, new_data)
  VALUES (auth.uid(), 'emergency_dispatch.offered', 'emergency_dispatches', result.id, NULL, jsonb_build_object('emergency_id', e.id, 'ambulance_id', candidate.id, 'distance_km', distance));

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_emergency_hospital(
  p_emergency_id uuid,
  p_hospital_id uuid
) RETURNS public.emergencies
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_e public.emergencies%ROWTYPE;
  v_h public.hospitals%ROWTYPE;
  v_role public.app_role;
  v_op_city text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  v_role := public.current_role();
  IF v_role NOT IN ('emergency_operator', 'ambulance_driver', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'emergency role required';
  END IF;

  SELECT * INTO v_e FROM public.emergencies WHERE id = p_emergency_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'emergency not found'; END IF;
  IF v_e.status IN ('resolved', 'cancelled') THEN
    RAISE EXCEPTION 'cannot assign hospital to a closed emergency';
  END IF;

  IF v_role = 'ambulance_driver' AND NOT EXISTS (
    SELECT 1 FROM public.ambulances a WHERE a.id = v_e.assigned_ambulance_id AND a.driver_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'only the assigned ambulance driver may change receiving hospital';
  END IF;

  IF v_role = 'emergency_operator' THEN
    SELECT city INTO v_op_city FROM public.profiles WHERE id = auth.uid();
    IF v_op_city IS NOT NULL AND v_e.city IS NOT NULL AND lower(trim(v_op_city)) <> lower(trim(v_e.city)) THEN
      RAISE EXCEPTION 'emergency is outside your dispatch region';
    END IF;
  END IF;

  SELECT * INTO v_h FROM public.hospitals WHERE id = p_hospital_id AND verification = 'verified';
  IF NOT FOUND THEN RAISE EXCEPTION 'verified hospital required'; END IF;

  UPDATE public.emergencies
  SET assigned_hospital_id = p_hospital_id,
      log = COALESCE(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'event', 'hospital_assigned', 'hospital_id', p_hospital_id, 'hospital_name', v_h.name, 'by', auth.uid()
      ))
  WHERE id = p_emergency_id
  RETURNING * INTO v_e;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (
    v_h.owner_id, 'emergency_er_prealert',
    'Incoming ER emergency patient (' || UPPER(v_e.type) || ')',
    'SOS-' || UPPER(LEFT(v_e.id::text, 6)) || ' routed to ' || v_h.name || '. Prepare ER intake.',
    jsonb_build_object('emergency_id', v_e.id, 'hospital_id', v_h.id, 'route', '/app/hospital'),
    'critical'
  );

  RETURN v_e;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_emergency_status(
  p_emergency_id uuid,
  p_status emergency_status
) RETURNS public.emergencies
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  e public.emergencies;
  a public.ambulances;
  hr public.hospitals;
  allowed boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO e FROM public.emergencies WHERE id = p_emergency_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Emergency not found'; END IF;

  SELECT * INTO a FROM public.ambulances WHERE id = e.assigned_ambulance_id FOR UPDATE;
  SELECT * INTO hr FROM public.hospitals WHERE id = e.assigned_hospital_id;

  IF public.current_role() = 'ambulance_driver' THEN
    IF a.id IS NULL OR a.driver_id <> auth.uid() THEN RAISE EXCEPTION 'You are not the assigned ambulance driver'; END IF;
    allowed :=
      (e.status = 'dispatched' AND p_status = 'on_scene') OR
      (e.status = 'on_scene' AND p_status = 'transporting') OR
      (e.status = 'transporting' AND p_status = 'arrived');
  ELSIF public.current_role() = 'hospital' THEN
    allowed := hr.owner_id = auth.uid() AND e.status = 'arrived' AND p_status = 'resolved';
  ELSIF public.current_role() IN ('emergency_operator', 'admin', 'super_admin') THEN
    allowed :=
      (e.status = 'active' AND p_status = 'cancelled') OR
      (e.status = 'dispatched' AND p_status IN ('on_scene', 'cancelled')) OR
      (e.status = 'on_scene' AND p_status IN ('transporting', 'cancelled')) OR
      (e.status = 'transporting' AND p_status IN ('arrived', 'cancelled', 'resolved')) OR
      (e.status = 'arrived' AND p_status = 'resolved');
  END IF;

  IF NOT allowed THEN RAISE EXCEPTION 'Invalid emergency status transition'; END IF;

  UPDATE public.emergencies
  SET status = p_status,
      assigned_ambulance_id = CASE WHEN p_status = 'cancelled' THEN NULL ELSE assigned_ambulance_id END,
      assigned_hospital_id = CASE WHEN p_status = 'cancelled' THEN NULL ELSE assigned_hospital_id END,
      resolved_at = CASE WHEN p_status = 'resolved' THEN now() ELSE resolved_at END,
      updated_at = now(),
      log = COALESCE(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'status_' || p_status::text, 'by', auth.uid()))
  WHERE id = e.id
  RETURNING * INTO e;

  IF p_status = 'resolved' THEN
    UPDATE public.emergency_dispatches SET status = 'completed', completed_at = now()
    WHERE emergency_id = e.id AND status = 'accepted';
    IF a.id IS NOT NULL THEN
      UPDATE public.ambulances SET status = 'available', updated_at = now() WHERE id = a.id AND driver_id = a.driver_id;
    END IF;
  ELSIF p_status = 'cancelled' THEN
    UPDATE public.emergency_dispatches SET status = 'cancelled', responded_at = COALESCE(responded_at, now())
    WHERE emergency_id = e.id AND status IN ('offered', 'accepted');
    UPDATE public.ambulances SET status = 'available', updated_at = now()
    WHERE id IN (
      SELECT ambulance_id FROM public.emergency_dispatches WHERE emergency_id = e.id AND status = 'cancelled'
    ) AND status IN ('dispatched', 'busy');
  END IF;

  RETURN e;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Admin, Gov, Research & Auth / MFA Fixes
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_anomalies()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  RETURN jsonb_build_object(
    'ai_rate_limit_hits', (
      SELECT COUNT(*) FROM public.ai_rate_limits
      WHERE request_count >= 25 AND window_start >= now() - interval '24 hours'
    ),
    'sos_last_hour', (SELECT COUNT(*) FROM public.emergencies WHERE created_at >= now() - interval '1 hour'),
    'pending_erasure_requests', (
      SELECT COUNT(DISTINCT al.record_id)
      FROM public.audit_logs al
      WHERE al.action = 'gdpr.erasure_requested'
        AND al.created_at >= now() - interval '30 days'
        AND NOT EXISTS (
          SELECT 1 FROM public.audit_logs done
          WHERE done.action = 'gdpr.erasure_completed'
            AND done.record_id = al.record_id
            AND done.created_at >= al.created_at
        )
    ),
    'er_diversion_hospitals', (SELECT COUNT(*) FROM public.hospitals WHERE er_diversion = true)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_user_role(
  p_profile_id uuid,
  p_role public.app_role
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target public.profiles%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  IF p_profile_id = auth.uid() THEN RAISE EXCEPTION 'administrators cannot change their own role'; END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile not found'; END IF;

  IF (v_target.role IN ('admin', 'super_admin') OR p_role IN ('admin', 'super_admin'))
     AND public.current_role() <> 'super_admin' THEN
    RAISE EXCEPTION 'super_admin privilege required to assign or modify administrative roles';
  END IF;

  IF v_target.role = 'emergency_responder' AND p_role <> 'emergency_responder' THEN
    UPDATE public.emergency_agency_members SET is_active = false
    WHERE user_id = p_profile_id AND is_active = true;
    UPDATE public.emergency_agency_dispatches
    SET status = 'cancelled', responded_at = COALESCE(responded_at, now()), completed_at = COALESCE(completed_at, now())
    WHERE assigned_member_id = p_profile_id AND status IN ('acknowledged', 'en_route', 'on_scene');
  END IF;

  UPDATE public.profiles
  SET role = p_role, requested_role = NULL, updated_at = now()
  WHERE id = p_profile_id;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, old_data, new_data)
  VALUES (
    auth.uid(), 'user.role_updated', 'profiles', p_profile_id::text,
    jsonb_build_object('role', v_target.role), jsonb_build_object('role', p_role)
  );

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    p_profile_id, 'user_role_updated', 'Account role updated',
    'An administrator updated your MedSphere role to ' || replace(p_role::text, '_', ' ') || '.',
    jsonb_build_object('role', p_role, 'route', '/app'), 'high'
  );

  RETURN p_profile_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_upsert_ambulance(
  p_vehicle_no text,
  p_type text DEFAULT 'als',
  p_hospital_id uuid DEFAULT NULL,
  p_driver_dhi text DEFAULT NULL,
  p_equipment text[] DEFAULT '{}'::text[],
  p_status public.ambulance_status DEFAULT 'available'
) RETURNS public.ambulances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver uuid;
  v_driver_role public.app_role;
  v_amb public.ambulances%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  IF NULLIF(trim(COALESCE(p_driver_dhi, '')), '') IS NOT NULL THEN
    SELECT id, role INTO v_driver, v_driver_role
    FROM public.profiles WHERE upper(digital_health_id) = upper(trim(p_driver_dhi));
    IF v_driver IS NULL THEN RAISE EXCEPTION 'driver Digital Health ID not found'; END IF;
    IF v_driver_role IN ('admin', 'super_admin') THEN
      RAISE EXCEPTION 'administrative accounts cannot be assigned as ambulance drivers';
    END IF;
    IF v_driver_role = 'citizen' THEN
      UPDATE public.profiles SET role = 'ambulance_driver', updated_at = now() WHERE id = v_driver;
    END IF;
  END IF;

  INSERT INTO public.ambulances (vehicle_no, type, hospital_id, driver_id, equipment, status, updated_at)
  VALUES (upper(trim(p_vehicle_no)), COALESCE(p_type, 'als'), p_hospital_id, v_driver, COALESCE(p_equipment, '{}'::text[]), COALESCE(p_status, 'available'), now())
  ON CONFLICT (vehicle_no) DO UPDATE SET
    type = EXCLUDED.type,
    hospital_id = EXCLUDED.hospital_id,
    driver_id = COALESCE(EXCLUDED.driver_id, public.ambulances.driver_id),
    equipment = EXCLUDED.equipment,
    status = EXCLUDED.status,
    updated_at = now()
  RETURNING * INTO v_amb;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'ambulance.upserted', 'ambulances', v_amb.id::text, jsonb_build_object('vehicle_no', v_amb.vehicle_no, 'driver_id', v_amb.driver_id, 'status', v_amb.status));

  RETURN v_amb;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_anonymized_cohort_stats(
  p_study_id uuid,
  p_region text DEFAULT NULL,
  p_diagnosis text DEFAULT NULL
)
RETURNS TABLE (
  region_id text,
  diagnosis text,
  patient_count bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  study public.research_studies%rowtype;
  caller_region text;
  normalized_region text;
  normalized_diagnosis text;
  result_groups int := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF public.current_role() <> 'researcher' THEN RAISE EXCEPTION 'researcher access required'; END IF;

  SELECT * INTO study
  FROM public.research_studies
  WHERE id = p_study_id AND researcher_id = auth.uid() AND status = 'approved';
  IF NOT FOUND THEN RAISE EXCEPTION 'approved research study access required'; END IF;

  SELECT lower(COALESCE(nullif(trim(p.region_id), ''), 'national'))
  INTO caller_region FROM public.profiles p WHERE p.id = auth.uid();

  normalized_region := lower(nullif(trim(p_region), ''));
  normalized_diagnosis := nullif(trim(p_diagnosis), '');

  IF normalized_region IS NOT NULL
     AND caller_region <> 'national'
     AND normalized_region <> caller_region THEN
    RAISE EXCEPTION 'requested region is outside your residency scope';
  END IF;

  IF study.scope_region IS NOT NULL
     AND lower(study.scope_region) <> 'national'
     AND caller_region <> 'national'
     AND lower(study.scope_region) <> caller_region THEN
    RAISE EXCEPTION 'study is outside your assigned research region';
  END IF;

  IF normalized_region IS NULL THEN
    normalized_region := CASE
      WHEN caller_region = 'national' THEN COALESCE(lower(nullif(trim(study.scope_region), '')), 'national')
      ELSE caller_region
    END;
  END IF;

  IF char_length(COALESCE(normalized_diagnosis, '')) > 120 THEN
    RAISE EXCEPTION 'diagnosis filter is too long';
  END IF;

  RETURN QUERY
  SELECT
    mr.region_id,
    COALESCE(mr.diagnosis, 'Unknown') AS diagnosis,
    COUNT(DISTINCT mr.patient_id) AS patient_count
  FROM public.medical_records mr
  WHERE (normalized_region = 'national' OR lower(mr.region_id) = normalized_region)
    AND (normalized_diagnosis IS NULL OR mr.diagnosis ILIKE '%' || normalized_diagnosis || '%')
  GROUP BY mr.region_id, mr.diagnosis
  HAVING COUNT(DISTINCT mr.patient_id) >= 5
  ORDER BY COUNT(DISTINCT mr.patient_id) DESC;

  GET DIAGNOSTICS result_groups = row_count;

  INSERT INTO public.research_query_audit(
    study_id, researcher_id, requested_region, diagnosis_filter, result_group_count
  ) VALUES (
    study.id, auth.uid(), normalized_region, normalized_diagnosis, result_groups
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_review_research_study(
  p_study_id uuid,
  p_status text,
  p_scope_region text DEFAULT 'national'
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_study public.research_studies%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  IF p_status NOT IN ('pending', 'approved', 'rejected') THEN
    RAISE EXCEPTION 'invalid research study status';
  END IF;

  UPDATE public.research_studies
  SET status = p_status::public.study_status,
      scope_region = COALESCE(NULLIF(trim(COALESCE(p_scope_region, '')), ''), scope_region),
      approved_by = CASE WHEN p_status = 'approved' THEN auth.uid() ELSE NULL END,
      approved_at = CASE WHEN p_status = 'approved' THEN now() ELSE NULL END,
      updated_at = now()
  WHERE id = p_study_id
  RETURNING * INTO v_study;

  IF NOT FOUND THEN RAISE EXCEPTION 'research study not found'; END IF;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'research_study.' || p_status, 'research_studies', p_study_id::text, jsonb_build_object('status', p_status, 'scope_region', v_study.scope_region));

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    v_study.researcher_id, 'research_study_reviewed',
    'Research study ' || p_status,
    'Study "' || left(v_study.title, 80) || '" was marked ' || p_status || ' (scope: ' || COALESCE(v_study.scope_region, 'national') || ').',
    jsonb_build_object('study_id', v_study.id, 'route', '/app/research'),
    'high'
  );

  RETURN p_study_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_facility(
  p_kind text,
  p_facility_id uuid,
  p_status public.verification_status,
  p_reason text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner uuid;
  v_name text;
  v_route text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  IF p_status NOT IN ('verified', 'rejected', 'suspended') THEN RAISE EXCEPTION 'invalid verification status'; END IF;

  IF p_kind = 'hospital' THEN
    UPDATE public.hospitals SET verification = p_status WHERE id = p_facility_id RETURNING owner_id, name INTO v_owner, v_name;
    v_route := '/app/hospital';
  ELSIF p_kind = 'laboratory' THEN
    UPDATE public.laboratories SET verification = p_status WHERE id = p_facility_id RETURNING owner_id, name INTO v_owner, v_name;
    v_route := '/app/laboratory';
  ELSIF p_kind = 'pharmacy' THEN
    UPDATE public.pharmacies SET verification = p_status WHERE id = p_facility_id RETURNING owner_id, name INTO v_owner, v_name;
    v_route := '/app/pharmacy';
  ELSIF p_kind = 'blood_bank' THEN
    UPDATE public.blood_banks SET verification = p_status WHERE id = p_facility_id RETURNING owner_id, name INTO v_owner, v_name;
    v_route := '/app/blood';
  ELSE
    RAISE EXCEPTION 'unsupported facility kind';
  END IF;

  IF v_owner IS NULL THEN RAISE EXCEPTION 'facility not found'; END IF;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (
    v_owner, 'facility_verification_updated', v_name || ' verification ' || p_status::text,
    COALESCE(NULLIF(left(trim(COALESCE(p_reason, '')), 300), ''), 'Administrator review decision recorded.'),
    jsonb_build_object('kind', p_kind, 'facility_id', p_facility_id, 'route', v_route), 'high'
  );

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'facility.' || p_status::text, p_kind, p_facility_id::text, jsonb_build_object('status', p_status, 'reason', p_reason));

  RETURN p_facility_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_requested_role(
  p_profile_id uuid,
  p_approve boolean
) RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target public.profiles%rowtype;
  requested public.app_role;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'Administrator access required'; END IF;
  SELECT * INTO target FROM public.profiles WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile not found'; END IF;
  IF target.role IN ('admin','super_admin') THEN RAISE EXCEPTION 'Administrative profiles cannot be changed through role requests'; END IF;

  requested := target.requested_role;
  IF requested IS NULL THEN RAISE EXCEPTION 'No pending role request'; END IF;
  IF requested IN ('admin','super_admin','emergency_responder') THEN
    RAISE EXCEPTION 'Role cannot be provisioned through public signup requests';
  END IF;

  UPDATE public.profiles
  SET role = CASE WHEN p_approve THEN requested ELSE role END, requested_role = NULL
  WHERE id = target.id
  RETURNING * INTO target;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES(auth.uid(), CASE WHEN p_approve THEN 'profile.role_request.approved' ELSE 'profile.role_request.rejected' END,
    'profiles', target.id::text, jsonb_build_object('requested_role', requested, 'provisioned_role', target.role, 'approved', p_approve));

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    target.id, 'role_request_resolved',
    CASE WHEN p_approve THEN 'Role request approved' ELSE 'Role request declined' END,
    CASE WHEN p_approve THEN 'Your requested role (' || replace(requested::text, '_', ' ') || ') has been provisioned.'
         ELSE 'Your requested role (' || replace(requested::text, '_', ' ') || ') was not approved.' END,
    jsonb_build_object('role', target.role, 'route', '/app'), 'high'
  );

  RETURN target;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_upsert_setting(
  p_key text,
  p_value jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  INSERT INTO public.settings(key, value) VALUES (trim(p_key), COALESCE(p_value, '{}'::jsonb))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'setting.upserted', 'settings', trim(p_key), COALESCE(p_value, '{}'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_my_mfa_status(p_enabled boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  UPDATE public.profiles SET mfa_enabled = COALESCE(p_enabled, false), updated_at = now() WHERE id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.sync_my_mfa_status(boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.sync_my_mfa_status(boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_gov_analytics_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_citizens bigint;
  v_doctors bigint;
  v_hospitals bigint;
  v_appointments_today bigint;
  v_active_emergencies bigint;
  v_blood_units bigint;
  v_waiting_recipients bigint;
  v_active_donors bigint;
  v_active_blood_donors bigint;
  v_blood_by_group jsonb;
  v_regional_occupancy jsonb;
  v_weekly_appointments jsonb;
BEGIN
  IF auth.uid() IS NULL
     OR public.current_role() NOT IN ('government', 'researcher', 'admin', 'super_admin', 'blood_bank', 'hospital') THEN
    RAISE EXCEPTION 'Unauthorized analytics overview access';
  END IF;

  SELECT count(*) INTO v_citizens FROM public.profiles WHERE role = 'citizen';
  SELECT count(*) INTO v_doctors FROM public.doctors WHERE verification = 'verified';
  SELECT count(*) INTO v_hospitals FROM public.hospitals WHERE verification = 'verified';
  SELECT count(*) INTO v_appointments_today
    FROM public.appointments
    WHERE day = (now() AT TIME ZONE 'Asia/Dhaka')::date;
  SELECT count(*) INTO v_active_emergencies
    FROM public.emergencies
    WHERE status IN ('active', 'dispatched', 'on_scene', 'transporting', 'arrived');
  SELECT COALESCE(sum(units_available), 0) INTO v_blood_units FROM public.blood_inventory;
  SELECT count(*) INTO v_waiting_recipients FROM public.organ_recipients WHERE status = 'waiting';
  SELECT count(*) INTO v_active_donors FROM public.organ_donors WHERE status = 'active';
  SELECT count(*) INTO v_active_blood_donors FROM public.blood_donors WHERE is_eligible = true AND is_available = true;

  SELECT COALESCE(jsonb_object_agg(bg, units), '{}'::jsonb) INTO v_blood_by_group
  FROM (
    SELECT g.bg, COALESCE(sum(bi.units_available), 0) AS units
    FROM unnest(ARRAY['O-','O+','A-','A+','B-','B+','AB-','AB+']::blood_group[]) AS g(bg)
    LEFT JOIN public.blood_inventory bi ON bi.blood_group = g.bg
    GROUP BY g.bg
  ) b;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('city', city, 'occupancyPct', occ)), '[]'::jsonb) INTO v_regional_occupancy
  FROM (
    SELECT COALESCE(NULLIF(trim(city), ''), 'National') AS city,
      CASE WHEN sum(bed_capacity) > 0 THEN round(((sum(bed_capacity) - sum(beds_available))::numeric / sum(bed_capacity)::numeric) * 100, 1) ELSE 0 END AS occ
    FROM public.hospitals WHERE verification = 'verified'
    GROUP BY COALESCE(NULLIF(trim(city), ''), 'National')
    ORDER BY sum(bed_capacity) DESC LIMIT 8
  ) r;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('label', 'W' || w_idx, 'count', cnt) ORDER BY w_idx), '[]'::jsonb) INTO v_weekly_appointments
  FROM (
    SELECT s.w_idx, count(a.id) AS cnt
    FROM generate_series(1, 6) AS s(w_idx)
    LEFT JOIN public.appointments a
      ON a.scheduled_at >= now() - make_interval(weeks => (7 - s.w_idx))
     AND a.scheduled_at <  now() - make_interval(weeks => (6 - s.w_idx))
    GROUP BY s.w_idx
  ) w;

  RETURN jsonb_build_object(
    'citizens', COALESCE(v_citizens, 0),
    'doctors', COALESCE(v_doctors, 0),
    'hospitals', COALESCE(v_hospitals, 0),
    'appointmentsToday', COALESCE(v_appointments_today, 0),
    'activeEmergencies', COALESCE(v_active_emergencies, 0),
    'bloodUnits', COALESCE(v_blood_units, 0),
    'waitingRecipients', COALESCE(v_waiting_recipients, 0),
    'activeDonors', COALESCE(v_active_donors, 0),
    'activeBloodDonors', COALESCE(v_active_blood_donors, 0),
    'bloodByGroup', COALESCE(v_blood_by_group, '{}'::jsonb),
    'regionalOccupancy', COALESCE(v_regional_occupancy, '[]'::jsonb),
    'weeklyAppointments', COALESCE(v_weekly_appointments, '[]'::jsonb)
  );
END;
$$;
