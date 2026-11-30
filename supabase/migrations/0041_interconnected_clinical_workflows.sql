-- ============================================================================
-- Migration 0041: Interconnected Clinical, Pharmacy, Facility, ER & Billing Workflows
-- ============================================================================
-- 1. Vaccinations patient/doctor writes & patient document attachment RPC
-- 2. Doctor encounter safety profile (allergies, chronic_conditions, emergency_contacts)
-- 3. Completed-care feedback SELECT policy (restores owner/doctor/admin read access)
-- 4. Async appointment-linked Patient <-> Doctor conversations
-- 5. Prescription refill request lifecycle & doctor renewal RPCs
-- 6. Pharmacy fulfillment stages ('ready' pickup/delivery), stock availability & fulfillment notifications
-- 7. Fail-closed facility onboarding trigger + Admin multi-facility verification RPCs
-- 8. Emergency-to-Hospital ER bed capacity lookup & pre-arrival alert RPCs
-- 9. Server-computed patient billing & fee summary RPC
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Vaccinations & Patient External Document Vault
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS vaccinations_patient_write ON public.vaccinations;
CREATE POLICY vaccinations_patient_write ON public.vaccinations
FOR ALL
USING (patient_id = auth.uid() OR public.is_admin())
WITH CHECK (patient_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS vaccinations_doctor_insert ON public.vaccinations;
CREATE POLICY vaccinations_doctor_insert ON public.vaccinations
FOR INSERT
WITH CHECK (
  public.current_role() = 'doctor'
  AND public.is_treating_doctor(
    patient_id,
    (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
  )
);

CREATE OR REPLACE FUNCTION public.attach_patient_document_record(
  p_file_id uuid,
  p_record_type public.record_type,
  p_title text,
  p_notes text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_file public.files%ROWTYPE;
  v_city text;
  v_region text;
  v_record_id uuid := gen_random_uuid();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  IF p_title IS NULL OR length(trim(p_title)) < 2 THEN
    RAISE EXCEPTION 'document title is required';
  END IF;

  SELECT * INTO v_file FROM public.files WHERE id = p_file_id;
  IF NOT FOUND OR v_file.owner_id <> auth.uid() OR v_file.bucket <> 'documents' THEN
    RAISE EXCEPTION 'valid owned document file required';
  END IF;

  SELECT city INTO v_city FROM public.profiles WHERE id = auth.uid();
  v_region := public.normalize_region_id(v_city);

  INSERT INTO public.medical_records (
    id, patient_id, type, title, notes, attachments, region_id
  ) VALUES (
    v_record_id,
    auth.uid(),
    COALESCE(p_record_type, 'note'::public.record_type),
    left(trim(p_title), 160),
    NULLIF(left(trim(COALESCE(p_notes, '')), 1000), ''),
    ARRAY[p_file_id],
    v_region
  );

  RETURN v_record_id;
END;
$$;

REVOKE ALL ON FUNCTION public.attach_patient_document_record(uuid, public.record_type, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.attach_patient_document_record(uuid, public.record_type, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_patient_document_file(p_file_id uuid)
RETURNS TABLE (bucket text, path text, mime text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_file public.files%ROWTYPE;
  v_caller_doc uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT * INTO v_file FROM public.files WHERE id = p_file_id;
  IF NOT FOUND OR v_file.bucket <> 'documents' THEN
    RAISE EXCEPTION 'document not found';
  END IF;

  IF v_file.owner_id = auth.uid() OR public.is_admin() THEN
    RETURN QUERY SELECT v_file.bucket, v_file.path, v_file.mime;
    RETURN;
  END IF;

  IF public.current_role() = 'doctor' THEN
    SELECT id INTO v_caller_doc FROM public.doctors WHERE profile_id = auth.uid() AND verification = 'verified';
    IF v_caller_doc IS NOT NULL AND public.is_treating_doctor(v_file.owner_id, v_caller_doc) THEN
      RETURN QUERY SELECT v_file.bucket, v_file.path, v_file.mime;
      RETURN;
    END IF;
  END IF;

  RAISE EXCEPTION 'forbidden';
END;
$$;

REVOKE ALL ON FUNCTION public.get_patient_document_file(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_patient_document_file(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Doctor Encounter Safety Profile (Allergies, Conditions, Emergency Contacts)
-- ---------------------------------------------------------------------------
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
  v_patient_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT id INTO v_caller_doctor
  FROM public.doctors
  WHERE profile_id = auth.uid() AND verification = 'verified';

  IF v_caller_doctor IS NULL THEN
    RAISE EXCEPTION 'verified doctor required';
  END IF;

  SELECT patient_id INTO v_patient_id
  FROM public.appointments
  WHERE id = p_appointment_id
    AND doctor_id = v_caller_doctor
    AND status NOT IN ('cancelled', 'no_show');

  IF v_patient_id IS NULL THEN
    RAISE EXCEPTION 'encounter not accessible';
  END IF;

  RETURN QUERY
  SELECT
    COALESCE(pp.allergies, '{}'::text[]),
    COALESCE(pp.chronic_conditions, '{}'::text[]),
    COALESCE(p.emergency_contacts, '[]'::jsonb)
  FROM public.profiles p
  LEFT JOIN public.patient_profiles pp ON pp.profile_id = p.id
  WHERE p.id = v_patient_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_doctor_encounter_safety_profile(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_doctor_encounter_safety_profile(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Appointment Feedback SELECT Policy
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS feedback_read ON public.appointment_feedback;
CREATE POLICY feedback_read ON public.appointment_feedback
FOR SELECT USING (
  public.is_admin()
  OR EXISTS (
    SELECT 1
    FROM public.appointments a
    LEFT JOIN public.doctors d ON d.id = a.doctor_id
    WHERE a.id = appointment_id
      AND (a.patient_id = auth.uid() OR d.profile_id = auth.uid())
  )
);

-- ---------------------------------------------------------------------------
-- 4. Async Appointment Care Conversations (Video + Clinic, Active + Completed)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_or_create_appointment_conversation(p_appointment_id uuid)
RETURNS public.conversations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  a public.appointments%ROWTYPE;
  d public.doctors%ROWTYPE;
  c public.conversations%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT * INTO a
  FROM public.appointments
  WHERE id = p_appointment_id
    AND status IN ('confirmed', 'checked_in', 'in_progress', 'completed')
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'eligible appointment not found'; END IF;

  SELECT * INTO d FROM public.doctors WHERE id = a.doctor_id;

  IF auth.uid() <> a.patient_id AND auth.uid() <> d.profile_id THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('conversation:' || a.id::text, 0));

  SELECT * INTO c
  FROM public.conversations
  WHERE appointment_id = a.id
  ORDER BY created_at
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.conversations (appointment_id, subject)
    VALUES (
      a.id,
      CASE WHEN a.type = 'video' THEN 'Telemedicine consultation' ELSE 'Clinical follow-up' END
    )
    RETURNING * INTO c;
  END IF;

  INSERT INTO public.conversation_participants (conversation_id, user_id)
  VALUES (c.id, a.patient_id), (c.id, d.profile_id)
  ON CONFLICT DO NOTHING;

  RETURN c;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_conversations()
RETURNS TABLE (
  id uuid,
  appointment_id uuid,
  subject text,
  created_at timestamptz,
  counterpart_name text,
  counterpart_role text,
  specialty text,
  appointment_status public.appointment_status,
  scheduled_at timestamptz,
  last_message text,
  last_message_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  RETURN QUERY
  SELECT
    c.id,
    c.appointment_id,
    c.subject,
    c.created_at,
    COALESCE(other_p.full_name, 'Participant') AS counterpart_name,
    COALESCE(other_p.role::text, 'citizen') AS counterpart_role,
    d.specialty,
    a.status AS appointment_status,
    a.scheduled_at,
    lm.body AS last_message,
    lm.created_at AS last_message_at
  FROM public.conversation_participants me
  JOIN public.conversations c ON c.id = me.conversation_id
  LEFT JOIN public.appointments a ON a.id = c.appointment_id
  LEFT JOIN public.doctors d ON d.id = a.doctor_id
  LEFT JOIN public.conversation_participants other_cp
    ON other_cp.conversation_id = c.id AND other_cp.user_id <> auth.uid()
  LEFT JOIN public.profiles other_p ON other_p.id = other_cp.user_id
  LEFT JOIN LATERAL (
    SELECT m.body, m.created_at
    FROM public.messages m
    WHERE m.conversation_id = c.id
    ORDER BY m.created_at DESC
    LIMIT 1
  ) lm ON true
  WHERE me.user_id = auth.uid()
  ORDER BY COALESCE(lm.created_at, c.created_at) DESC
  LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_conversations() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_my_conversations() TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Prescription Refill Request Workflow
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.prescription_refill_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL REFERENCES public.prescriptions(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'declined', 'cancelled')),
  patient_note text,
  decision_note text,
  resolved_prescription_id uuid REFERENCES public.prescriptions(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS prescription_refill_patient_idx
  ON public.prescription_refill_requests(patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS prescription_refill_doctor_idx
  ON public.prescription_refill_requests(doctor_id, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS prescription_refill_one_open_idx
  ON public.prescription_refill_requests(prescription_id)
  WHERE status = 'requested';

ALTER TABLE public.prescription_refill_requests ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS trg_prescription_refill_updated_at ON public.prescription_refill_requests;
CREATE TRIGGER trg_prescription_refill_updated_at
BEFORE UPDATE ON public.prescription_refill_requests
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP POLICY IF EXISTS refill_requests_select ON public.prescription_refill_requests;
CREATE POLICY refill_requests_select ON public.prescription_refill_requests
FOR SELECT USING (
  patient_id = auth.uid()
  OR public.is_admin()
  OR doctor_id = (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
);

CREATE OR REPLACE FUNCTION public.request_prescription_refill(
  p_prescription_id uuid,
  p_note text DEFAULT NULL
) RETURNS public.prescription_refill_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rx public.prescriptions%ROWTYPE;
  v_doc_profile uuid;
  v_existing public.prescription_refill_requests%ROWTYPE;
  v_created public.prescription_refill_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT * INTO v_rx
  FROM public.prescriptions
  WHERE id = p_prescription_id AND patient_id = auth.uid()
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'prescription not found';
  END IF;

  SELECT * INTO v_existing
  FROM public.prescription_refill_requests
  WHERE prescription_id = p_prescription_id AND status = 'requested'
  LIMIT 1;
  IF FOUND THEN RETURN v_existing; END IF;

  INSERT INTO public.prescription_refill_requests (
    prescription_id, patient_id, doctor_id, patient_note
  ) VALUES (
    p_prescription_id,
    auth.uid(),
    v_rx.doctor_id,
    NULLIF(left(trim(COALESCE(p_note, '')), 500), '')
  )
  RETURNING * INTO v_created;

  SELECT profile_id INTO v_doc_profile FROM public.doctors WHERE id = v_rx.doctor_id;
  IF v_doc_profile IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data, priority)
    VALUES (
      v_doc_profile,
      'prescription_refill_requested',
      'Prescription refill requested',
      'A patient requested renewal of a prior prescription.',
      jsonb_build_object('refill_id', v_created.id, 'prescription_id', p_prescription_id, 'route', '/app/doctor/patients'),
      'normal'
    );
  END IF;

  RETURN v_created;
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_prescription_refill(
  p_refill_id uuid,
  p_approve boolean,
  p_note text DEFAULT NULL
) RETURNS public.prescription_refill_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_doctor uuid;
  v_req public.prescription_refill_requests%ROWTYPE;
  v_old_rx public.prescriptions%ROWTYPE;
  v_new_rx_id uuid;
  v_updated public.prescription_refill_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT id INTO v_caller_doctor
  FROM public.doctors
  WHERE profile_id = auth.uid() AND verification = 'verified';

  IF v_caller_doctor IS NULL THEN RAISE EXCEPTION 'verified doctor required'; END IF;

  SELECT * INTO v_req
  FROM public.prescription_refill_requests
  WHERE id = p_refill_id AND doctor_id = v_caller_doctor AND status = 'requested'
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'pending refill request not found'; END IF;

  IF p_approve THEN
    SELECT * INTO v_old_rx FROM public.prescriptions WHERE id = v_req.prescription_id;
    INSERT INTO public.prescriptions (appointment_id, patient_id, doctor_id, status, notes)
    VALUES (
      v_old_rx.appointment_id,
      v_old_rx.patient_id,
      v_old_rx.doctor_id,
      'active',
      COALESCE(NULLIF(left(trim(COALESCE(p_note, '')), 500), ''), v_old_rx.notes, 'Refill approved')
    )
    RETURNING id INTO v_new_rx_id;

    INSERT INTO public.prescription_items (prescription_id, medicine_id, dosage, frequency, duration_days, instructions)
    SELECT v_new_rx_id, medicine_id, dosage, frequency, duration_days, instructions
    FROM public.prescription_items
    WHERE prescription_id = v_req.prescription_id;
  END IF;

  UPDATE public.prescription_refill_requests
  SET
    status = CASE WHEN p_approve THEN 'approved' ELSE 'declined' END,
    decision_note = NULLIF(left(trim(COALESCE(p_note, '')), 500), ''),
    resolved_prescription_id = v_new_rx_id
  WHERE id = p_refill_id
  RETURNING * INTO v_updated;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (
    v_req.patient_id,
    'prescription_refill_decided',
    CASE WHEN p_approve THEN 'Prescription refill approved' ELSE 'Prescription refill declined' END,
    CASE
      WHEN p_approve THEN 'A renewed active prescription has been issued in your Medical Records.'
      ELSE COALESCE(NULLIF(left(trim(COALESCE(p_note, '')), 300), ''), 'Contact your clinician to schedule a follow-up visit.')
    END,
    jsonb_build_object('refill_id', p_refill_id, 'route', '/app/records'),
    CASE WHEN p_approve THEN 'normal' ELSE 'high' END
  );

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    CASE WHEN p_approve THEN 'prescription_refill.approved' ELSE 'prescription_refill.declined' END,
    'prescription_refill_requests',
    p_refill_id::text,
    jsonb_build_object('approved', p_approve, 'resolved_prescription_id', v_new_rx_id)
  );

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_doctor_refill_requests()
RETURNS TABLE (
  id uuid,
  prescription_id uuid,
  patient_id uuid,
  patient_name text,
  status text,
  patient_note text,
  decision_note text,
  created_at timestamptz,
  medicines text[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_doctor uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT id INTO v_caller_doctor
  FROM public.doctors
  WHERE profile_id = auth.uid() AND verification = 'verified';

  IF v_caller_doctor IS NULL THEN RETURN; END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.prescription_id,
    r.patient_id,
    p.full_name AS patient_name,
    r.status,
    r.patient_note,
    r.decision_note,
    r.created_at,
    COALESCE(
      (
        SELECT array_agg(m.name ORDER BY m.name)
        FROM public.prescription_items pi
        JOIN public.medicines m ON m.id = pi.medicine_id
        WHERE pi.prescription_id = r.prescription_id
      ),
      '{}'::text[]
    ) AS medicines
  FROM public.prescription_refill_requests r
  JOIN public.profiles p ON p.id = r.patient_id
  WHERE r.doctor_id = v_caller_doctor
  ORDER BY (r.status = 'requested') DESC, r.created_at DESC
  LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.request_prescription_refill(uuid, text),
  public.respond_prescription_refill(uuid, boolean, text),
  public.get_doctor_refill_requests()
FROM public, anon;

GRANT EXECUTE ON FUNCTION public.request_prescription_refill(uuid, text),
  public.respond_prescription_refill(uuid, boolean, text),
  public.get_doctor_refill_requests()
TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Pharmacy Fulfillment Stages, Delivery Flag & Stock Discovery
-- ---------------------------------------------------------------------------
ALTER TABLE public.prescription_pharmacy_shares
  ADD COLUMN IF NOT EXISTS delivery_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fulfillment_notes text;

ALTER TABLE public.prescription_pharmacy_shares
  DROP CONSTRAINT IF EXISTS prescription_pharmacy_shares_status_check;

ALTER TABLE public.prescription_pharmacy_shares
  ADD CONSTRAINT prescription_pharmacy_shares_status_check
  CHECK (status IN ('shared', 'accepted', 'ready', 'fulfilled', 'cancelled'));

DROP INDEX IF EXISTS prescription_pharmacy_active_share_idx;
CREATE UNIQUE INDEX prescription_pharmacy_active_share_idx
  ON public.prescription_pharmacy_shares(prescription_id, pharmacy_id)
  WHERE status IN ('shared', 'accepted', 'ready');

DROP POLICY IF EXISTS prescription_pharmacy_shares_update ON public.prescription_pharmacy_shares;
CREATE POLICY prescription_pharmacy_shares_update ON public.prescription_pharmacy_shares
FOR UPDATE
USING (patient_id = auth.uid() AND status IN ('shared', 'accepted', 'ready'))
WITH CHECK (patient_id = auth.uid() AND status = 'cancelled');

CREATE OR REPLACE FUNCTION public.validate_prescription_pharmacy_share()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  prescription_patient uuid;
  pharmacy_verified verification_status;
BEGIN
  SELECT patient_id INTO prescription_patient
  FROM public.prescriptions WHERE id = NEW.prescription_id;
  IF prescription_patient IS NULL OR prescription_patient <> NEW.patient_id THEN
    RAISE EXCEPTION 'prescription and patient do not match';
  END IF;

  SELECT verification INTO pharmacy_verified
  FROM public.pharmacies WHERE id = NEW.pharmacy_id;
  IF pharmacy_verified IS DISTINCT FROM 'verified' THEN
    RAISE EXCEPTION 'verified pharmacy required';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status <> NEW.status THEN
    IF NOT (
      (OLD.status = 'shared' AND NEW.status IN ('accepted', 'ready', 'fulfilled', 'cancelled'))
      OR (OLD.status = 'accepted' AND NEW.status IN ('ready', 'fulfilled', 'cancelled'))
      OR (OLD.status = 'ready' AND NEW.status IN ('fulfilled', 'cancelled'))
    ) THEN
      RAISE EXCEPTION 'invalid prescription share status transition';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.share_prescription_with_pharmacy(
  p_prescription_id uuid,
  p_pharmacy_id uuid,
  p_delivery_requested boolean DEFAULT false
) RETURNS public.prescription_pharmacy_shares
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p_row public.prescriptions;
  ph_row public.pharmacies;
  share_row public.prescription_pharmacy_shares;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT * INTO p_row
  FROM public.prescriptions
  WHERE id = p_prescription_id AND patient_id = auth.uid()
  FOR SHARE;

  IF NOT FOUND OR p_row.status NOT IN ('active', 'pending') THEN
    RAISE EXCEPTION 'prescription is not available for pharmacy sharing';
  END IF;

  SELECT * INTO ph_row
  FROM public.pharmacies
  WHERE id = p_pharmacy_id AND verification = 'verified';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'verified pharmacy required';
  END IF;

  SELECT * INTO share_row
  FROM public.prescription_pharmacy_shares
  WHERE prescription_id = p_prescription_id
    AND pharmacy_id = p_pharmacy_id
    AND status IN ('shared', 'accepted', 'ready')
  LIMIT 1;

  IF FOUND THEN RETURN share_row; END IF;

  INSERT INTO public.prescription_pharmacy_shares (
    prescription_id, patient_id, pharmacy_id, delivery_requested
  ) VALUES (
    p_prescription_id,
    auth.uid(),
    p_pharmacy_id,
    COALESCE(p_delivery_requested, false) AND COALESCE(ph_row.delivery_enabled, false)
  )
  RETURNING * INTO share_row;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (
    ph_row.owner_id,
    'pharmacy_prescription_shared',
    'New shared prescription',
    CASE
      WHEN COALESCE(p_delivery_requested, false) AND COALESCE(ph_row.delivery_enabled, false)
        THEN 'A patient shared a prescription requesting delivery.'
      ELSE 'A patient shared a prescription for fulfillment.'
    END,
    jsonb_build_object('share_id', share_row.id, 'route', '/app/pharmacy'),
    'normal'
  );

  RETURN share_row;
END;
$$;

REVOKE ALL ON FUNCTION public.share_prescription_with_pharmacy(uuid, uuid, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.share_prescription_with_pharmacy(uuid, uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_prescription_share_stage(
  p_share_id uuid,
  p_status text,
  p_notes text DEFAULT NULL
) RETURNS public.prescription_pharmacy_shares
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_share public.prescription_pharmacy_shares%ROWTYPE;
  v_ph public.pharmacies%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF public.current_role() <> 'pharmacy' THEN RAISE EXCEPTION 'pharmacy role required'; END IF;
  IF p_status NOT IN ('accepted', 'ready') THEN RAISE EXCEPTION 'unsupported stage'; END IF;

  SELECT s.* INTO v_share
  FROM public.prescription_pharmacy_shares s
  JOIN public.pharmacies ph ON ph.id = s.pharmacy_id
  WHERE s.id = p_share_id
    AND ph.owner_id = auth.uid()
    AND ph.verification = 'verified'
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'prescription share not accessible'; END IF;

  SELECT * INTO v_ph FROM public.pharmacies WHERE id = v_share.pharmacy_id;

  UPDATE public.prescription_pharmacy_shares
  SET status = p_status,
      fulfillment_notes = COALESCE(NULLIF(left(trim(COALESCE(p_notes, '')), 500), ''), fulfillment_notes)
  WHERE id = p_share_id
  RETURNING * INTO v_share;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (
    v_share.patient_id,
    'pharmacy_status_updated',
    CASE WHEN p_status = 'accepted' THEN 'Pharmacy accepted your prescription'
         ELSE 'Prescription ready at ' || v_ph.name END,
    COALESCE(v_share.fulfillment_notes, CASE WHEN p_status = 'ready' THEN 'Your medicines are prepared for pickup or dispatch.' ELSE 'The pharmacy is preparing your medicines.' END),
    jsonb_build_object('share_id', v_share.id, 'route', '/app/records'),
    'normal'
  );

  RETURN v_share;
END;
$$;

CREATE OR REPLACE FUNCTION public.fulfill_prescription_share(
  p_share_id uuid
) RETURNS public.prescriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  share_row public.prescription_pharmacy_shares;
  result public.prescriptions;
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
    WHERE id = share_row.prescription_id
      AND status IN ('active', 'pending')
  ) THEN
    RAISE EXCEPTION 'prescription is no longer available for fulfillment';
  END IF;

  -- Deduct one pack/unit per stocked medicine row for this pharmacy when tracked
  UPDATE public.pharmacy_inventory inv
  SET quantity = GREATEST(0, inv.quantity - 1),
      updated_at = now()
  FROM public.prescription_items pi
  WHERE pi.prescription_id = share_row.prescription_id
    AND inv.pharmacy_id = share_row.pharmacy_id
    AND inv.medicine_id = pi.medicine_id
    AND inv.quantity > 0;

  UPDATE public.prescription_pharmacy_shares SET status = 'fulfilled' WHERE id = share_row.id;
  UPDATE public.prescription_pharmacy_shares
  SET status = 'cancelled'
  WHERE prescription_id = share_row.prescription_id
    AND id <> share_row.id
    AND status IN ('shared', 'accepted', 'ready');

  UPDATE public.prescriptions SET status = 'fulfilled'
  WHERE id = share_row.prescription_id
  RETURNING * INTO result;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (
    share_row.patient_id,
    'pharmacy_fulfilled',
    'Prescription fulfilled',
    'Your prescription has been marked as dispensed/fulfilled.',
    jsonb_build_object('prescription_id', share_row.prescription_id, 'route', '/app/records'),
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
DECLARE
  v_total int;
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
    COUNT(inv.medicine_id) FILTER (WHERE inv.quantity > 0)::int AS matched_items,
    v_total AS total_items,
    COALESCE(SUM(inv.price) FILTER (WHERE inv.quantity > 0), 0)::numeric(10, 2) AS estimated_total
  FROM public.pharmacies ph
  LEFT JOIN public.prescription_items pi ON pi.prescription_id = p_prescription_id
  LEFT JOIN public.pharmacy_inventory inv ON inv.pharmacy_id = ph.id AND inv.medicine_id = pi.medicine_id
  WHERE ph.verification = 'verified'
  GROUP BY ph.id, ph.name, ph.city, ph.delivery_enabled
  ORDER BY matched_items DESC, ph.delivery_enabled DESC, ph.name ASC
  LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.update_prescription_share_stage(uuid, text, text),
  public.get_pharmacy_stock_availability(uuid)
FROM public, anon;
GRANT EXECUTE ON FUNCTION public.update_prescription_share_stage(uuid, text, text),
  public.get_pharmacy_stock_availability(uuid)
TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. Fail-Closed Facility Insert Guard & Admin Verification Queue
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_pending_facility_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    NEW.verification := 'pending';
    IF to_jsonb(NEW) ? 'owner_id' THEN
      IF (to_jsonb(NEW)->>'owner_id')::uuid IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'facility owner must match authenticated user';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_hospitals_pending_insert ON public.hospitals;
CREATE TRIGGER trg_hospitals_pending_insert
BEFORE INSERT ON public.hospitals
FOR EACH ROW EXECUTE FUNCTION public.enforce_pending_facility_insert();

DROP TRIGGER IF EXISTS trg_laboratories_pending_insert ON public.laboratories;
CREATE TRIGGER trg_laboratories_pending_insert
BEFORE INSERT ON public.laboratories
FOR EACH ROW EXECUTE FUNCTION public.enforce_pending_facility_insert();

DROP TRIGGER IF EXISTS trg_pharmacies_pending_insert ON public.pharmacies;
CREATE TRIGGER trg_pharmacies_pending_insert
BEFORE INSERT ON public.pharmacies
FOR EACH ROW EXECUTE FUNCTION public.enforce_pending_facility_insert();

DROP TRIGGER IF EXISTS trg_blood_banks_pending_insert ON public.blood_banks;
CREATE TRIGGER trg_blood_banks_pending_insert
BEFORE INSERT ON public.blood_banks
FOR EACH ROW EXECUTE FUNCTION public.enforce_pending_facility_insert();

CREATE OR REPLACE FUNCTION public.get_pending_facilities()
RETURNS TABLE (
  kind text,
  id uuid,
  name text,
  license_no text,
  city text,
  owner_id uuid,
  owner_name text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin access required';
  END IF;

  RETURN QUERY
  SELECT 'hospital'::text, h.id, h.name, h.license_no, h.city, h.owner_id, p.full_name, h.created_at
  FROM public.hospitals h JOIN public.profiles p ON p.id = h.owner_id
  WHERE h.verification = 'pending'
  UNION ALL
  SELECT 'laboratory'::text, l.id, l.name, l.license_no, l.city, l.owner_id, p.full_name, now()
  FROM public.laboratories l JOIN public.profiles p ON p.id = l.owner_id
  WHERE l.verification = 'pending'
  UNION ALL
  SELECT 'pharmacy'::text, ph.id, ph.name, ph.license_no, ph.city, ph.owner_id, p.full_name, now()
  FROM public.pharmacies ph JOIN public.profiles p ON p.id = ph.owner_id
  WHERE ph.verification = 'pending'
  UNION ALL
  SELECT 'blood_bank'::text, b.id, b.name, b.license_no, b.city, b.owner_id, p.full_name, now()
  FROM public.blood_banks b JOIN public.profiles p ON p.id = b.owner_id
  WHERE b.verification = 'pending'
  ORDER BY name ASC;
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
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin access required';
  END IF;

  IF p_status NOT IN ('verified', 'rejected', 'suspended') THEN
    RAISE EXCEPTION 'invalid verification status';
  END IF;

  IF p_kind = 'hospital' THEN
    UPDATE public.hospitals SET verification = p_status WHERE id = p_facility_id RETURNING owner_id, name INTO v_owner, v_name;
  ELSIF p_kind = 'laboratory' THEN
    UPDATE public.laboratories SET verification = p_status WHERE id = p_facility_id RETURNING owner_id, name INTO v_owner, v_name;
  ELSIF p_kind = 'pharmacy' THEN
    UPDATE public.pharmacies SET verification = p_status WHERE id = p_facility_id RETURNING owner_id, name INTO v_owner, v_name;
  ELSIF p_kind = 'blood_bank' THEN
    UPDATE public.blood_banks SET verification = p_status WHERE id = p_facility_id RETURNING owner_id, name INTO v_owner, v_name;
  ELSE
    RAISE EXCEPTION 'unsupported facility kind';
  END IF;

  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'facility not found';
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (
    v_owner,
    'facility_verification_updated',
    v_name || ' verification ' || p_status::text,
    COALESCE(NULLIF(left(trim(COALESCE(p_reason, '')), 300), ''), 'Administrator review decision recorded.'),
    jsonb_build_object('kind', p_kind, 'facility_id', p_facility_id),
    'high'
  );

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    'facility.' || p_status::text,
    p_kind,
    p_facility_id::text,
    jsonb_build_object('status', p_status, 'reason', p_reason)
  );

  RETURN p_facility_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_pending_facilities(), public.verify_facility(text, uuid, public.verification_status, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_pending_facilities(), public.verify_facility(text, uuid, public.verification_status, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. Emergency -> Hospital ER Capacity & Incoming Pre-Arrival Alerts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_verified_er_hospitals(p_city text DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  name text,
  city text,
  phone text,
  beds_available int,
  icu_available int,
  emergency_capacity int
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF public.current_role() NOT IN ('emergency_operator', 'ambulance_driver', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'emergency role required';
  END IF;

  RETURN QUERY
  SELECT h.id, h.name, h.city, h.phone, h.beds_available, h.icu_available, h.emergency_capacity
  FROM public.hospitals h
  WHERE h.verification = 'verified'
    AND (p_city IS NULL OR trim(p_city) = '' OR lower(COALESCE(h.city, '')) = lower(trim(p_city)))
  ORDER BY (h.icu_available + h.beds_available) DESC, h.name ASC
  LIMIT 50;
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
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF public.current_role() NOT IN ('emergency_operator', 'ambulance_driver', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'emergency role required';
  END IF;

  SELECT * INTO v_h FROM public.hospitals WHERE id = p_hospital_id AND verification = 'verified';
  IF NOT FOUND THEN RAISE EXCEPTION 'verified hospital required'; END IF;

  UPDATE public.emergencies
  SET
    assigned_hospital_id = p_hospital_id,
    log = log || jsonb_build_array(jsonb_build_object(
      'at', now(),
      'event', 'hospital_assigned',
      'hospital_id', p_hospital_id,
      'hospital_name', v_h.name,
      'by', auth.uid()
    ))
  WHERE id = p_emergency_id
  RETURNING * INTO v_e;

  IF NOT FOUND THEN RAISE EXCEPTION 'emergency not found'; END IF;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (
    v_h.owner_id,
    'emergency_er_prealert',
    'Incoming ER emergency patient (' || UPPER(v_e.type) || ')',
    'SOS-' || UPPER(LEFT(v_e.id::text, 6)) || ' routed to ' || v_h.name || '. Prepare ER intake.',
    jsonb_build_object('emergency_id', v_e.id, 'hospital_id', v_h.id, 'route', '/app/hospital'),
    'critical'
  );

  RETURN v_e;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_hospital_incoming_emergencies()
RETURNS TABLE (
  id uuid,
  type text,
  status public.emergency_status,
  city text,
  address text,
  lat double precision,
  lng double precision,
  created_at timestamptz,
  assigned_hospital_id uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  RETURN QUERY
  SELECT
    e.id, e.type, e.status, e.city, e.address, e.lat, e.lng, e.created_at, e.assigned_hospital_id
  FROM public.emergencies e
  JOIN public.hospitals h ON h.id = e.assigned_hospital_id
  WHERE (h.owner_id = auth.uid() OR public.is_admin())
    AND e.status IN ('active', 'dispatched', 'on_scene', 'transporting', 'arrived')
  ORDER BY e.created_at DESC
  LIMIT 25;
END;
$$;

REVOKE ALL ON FUNCTION public.list_verified_er_hospitals(text),
  public.assign_emergency_hospital(uuid, uuid),
  public.get_hospital_incoming_emergencies()
FROM public, anon;
GRANT EXECUTE ON FUNCTION public.list_verified_er_hospitals(text),
  public.assign_emergency_hospital(uuid, uuid),
  public.get_hospital_incoming_emergencies()
TO authenticated;

-- ---------------------------------------------------------------------------
-- 9. Patient Billing & Itemized Healthcare Ledger Summary
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_billing_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_appts jsonb;
  v_labs jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(q) ORDER BY q.scheduled_at DESC), '[]'::jsonb)
  INTO v_appts
  FROM (
    SELECT
      a.id,
      a.scheduled_at,
      a.type,
      a.status,
      COALESCE(a.amount_charged, d.consultation_fee, 0)::numeric(10, 2) AS amount,
      p.full_name AS doctor_name,
      d.specialty,
      h.name AS hospital_name
    FROM public.appointments a
    JOIN public.doctors d ON d.id = a.doctor_id
    JOIN public.profiles p ON p.id = d.profile_id
    LEFT JOIN public.hospitals h ON h.id = a.hospital_id
    WHERE a.patient_id = auth.uid()
      AND a.status NOT IN ('cancelled')
    ORDER BY a.scheduled_at DESC
    LIMIT 50
  ) q;

  SELECT COALESCE(jsonb_agg(row_to_json(l) ORDER BY l.booked_at DESC), '[]'::jsonb)
  INTO v_labs
  FROM (
    SELECT
      lo.id,
      lo.booked_at,
      lo.status,
      lab.name AS lab_name,
      COALESCE(SUM(lt.price), 0)::numeric(10, 2) AS amount,
      COALESCE(array_agg(lt.name ORDER BY lt.name), '{}'::text[]) AS tests
    FROM public.lab_orders lo
    JOIN public.laboratories lab ON lab.id = lo.lab_id
    LEFT JOIN public.lab_order_items loi ON loi.order_id = lo.id
    LEFT JOIN public.lab_tests lt ON lt.id = loi.test_id
    WHERE lo.patient_id = auth.uid()
    GROUP BY lo.id, lo.booked_at, lo.status, lab.name
    ORDER BY lo.booked_at DESC
    LIMIT 50
  ) l;

  RETURN jsonb_build_object(
    'appointments', v_appts,
    'lab_orders', v_labs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_billing_summary() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_my_billing_summary() TO authenticated;
