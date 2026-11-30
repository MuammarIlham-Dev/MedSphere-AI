-- ============================================================================
-- Migration 0040: 10/10 Security, Directory Privacy, & Workflow Hardening
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Sanitized Public Doctor Directory & Cities (Fixes RLS + Removes Personal Phone PII)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_distinct_cities_public()
RETURNS TABLE (city text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT trim(c.city) AS city
  FROM (
    SELECT h.city
    FROM public.hospitals h
    WHERE h.verification = 'verified'
      AND h.city IS NOT NULL
      AND trim(h.city) <> ''
    UNION
    SELECT COALESCE(h.city, p.city) AS city
    FROM public.doctors d
    JOIN public.profiles p ON p.id = d.profile_id
    LEFT JOIN public.hospitals h ON h.id = d.hospital_id AND h.verification = 'verified'
    WHERE d.verification = 'verified'
      AND COALESCE(h.city, p.city) IS NOT NULL
      AND trim(COALESCE(h.city, p.city)) <> ''
  ) c
  ORDER BY trim(c.city);
$$;

REVOKE ALL ON FUNCTION public.list_distinct_cities_public() FROM public;
GRANT EXECUTE ON FUNCTION public.list_distinct_cities_public() TO anon, authenticated;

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
    -- Never expose a clinician's personal mobile number; expose only verified hospital reception phone.
    CASE WHEN h.verification = 'verified' THEN h.phone ELSE NULL END AS phone,
    CASE WHEN h.verification = 'verified' THEN h.name ELSE NULL END AS hospital_name
  FROM public.doctors d
  JOIN public.profiles p ON p.id = d.profile_id
  LEFT JOIN public.hospitals h ON h.id = d.hospital_id
  WHERE d.verification = 'verified';
$$;

REVOKE ALL ON FUNCTION public.list_verified_doctors_public() FROM public;
GRANT EXECUTE ON FUNCTION public.list_verified_doctors_public() TO anon, authenticated;

CREATE OR REPLACE VIEW public.distinct_cities
WITH (security_invoker = true)
AS
SELECT city FROM public.list_distinct_cities_public();

DROP VIEW IF EXISTS public.doctor_directory;

CREATE OR REPLACE VIEW public.doctor_directory
WITH (security_invoker = true)
AS
SELECT * FROM public.list_verified_doctors_public();

GRANT SELECT ON public.distinct_cities TO anon, authenticated;
GRANT SELECT ON public.doctor_directory TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Scoped Cross-Party Read RPCs (Avoids Broadening public.profiles RLS)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_appointments()
RETURNS TABLE (
  id uuid,
  patient_id uuid,
  doctor_id uuid,
  hospital_id uuid,
  scheduled_at timestamptz,
  day date,
  duration_min int,
  type public.consultation_type,
  status public.appointment_status,
  token_number int,
  reason text,
  cancel_reason text,
  amount_charged numeric(10,2),
  created_at timestamptz,
  doctor_name text,
  specialty text,
  hospital_name text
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
    a.id,
    a.patient_id,
    a.doctor_id,
    a.hospital_id,
    a.scheduled_at,
    a.day,
    a.duration_min,
    a.type,
    a.status,
    a.token_number,
    a.reason,
    a.cancel_reason,
    a.amount_charged,
    a.created_at,
    dp.full_name AS doctor_name,
    d.specialty,
    h.name AS hospital_name
  FROM public.appointments a
  JOIN public.doctors d ON d.id = a.doctor_id
  JOIN public.profiles dp ON dp.id = d.profile_id
  LEFT JOIN public.hospitals h ON h.id = a.hospital_id
  WHERE a.patient_id = auth.uid()
  ORDER BY a.scheduled_at ASC
  LIMIT 200;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_appointments() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_my_appointments() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_doctor_today_queue(
  p_doctor_id uuid,
  p_day date DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  patient_id uuid,
  doctor_id uuid,
  hospital_id uuid,
  scheduled_at timestamptz,
  day date,
  duration_min int,
  type public.consultation_type,
  status public.appointment_status,
  token_number int,
  reason text,
  cancel_reason text,
  amount_charged numeric(10,2),
  created_at timestamptz,
  patient_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_day date := COALESCE(p_day, (now() AT TIME ZONE 'Asia/Dhaka')::date);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.doctors d
    WHERE d.id = p_doctor_id
      AND (
        (d.profile_id = auth.uid() AND d.verification = 'verified')
        OR public.is_admin()
      )
  ) THEN
    RAISE EXCEPTION 'verified doctor access required';
  END IF;

  RETURN QUERY
  SELECT
    a.id,
    a.patient_id,
    a.doctor_id,
    a.hospital_id,
    a.scheduled_at,
    a.day,
    a.duration_min,
    a.type,
    a.status,
    a.token_number,
    a.reason,
    a.cancel_reason,
    a.amount_charged,
    a.created_at,
    pp.full_name AS patient_name
  FROM public.appointments a
  JOIN public.profiles pp ON pp.id = a.patient_id
  WHERE a.doctor_id = p_doctor_id
    AND a.day = target_day
  ORDER BY a.token_number ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_doctor_today_queue(uuid, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_doctor_today_queue(uuid, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_doctor_patients(p_doctor_id uuid)
RETURNS TABLE (
  patient_id uuid,
  patient_name text,
  last_seen timestamptz,
  visits bigint,
  active_status public.appointment_status,
  appointment_id uuid,
  type public.consultation_type,
  reason text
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

  IF NOT EXISTS (
    SELECT 1 FROM public.doctors d
    WHERE d.id = p_doctor_id
      AND (
        (d.profile_id = auth.uid() AND d.verification = 'verified')
        OR public.is_admin()
      )
  ) THEN
    RAISE EXCEPTION 'verified doctor access required';
  END IF;

  RETURN QUERY
  WITH ranked AS (
    SELECT
      a.patient_id,
      pp.full_name AS patient_name,
      a.scheduled_at,
      a.status,
      a.id AS appointment_id,
      a.type,
      a.reason,
      count(*) OVER (PARTITION BY a.patient_id) AS visits,
      row_number() OVER (PARTITION BY a.patient_id ORDER BY a.scheduled_at DESC) AS rn
    FROM public.appointments a
    JOIN public.profiles pp ON pp.id = a.patient_id
    WHERE a.doctor_id = p_doctor_id
  )
  SELECT
    r.patient_id,
    r.patient_name,
    r.scheduled_at AS last_seen,
    r.visits,
    r.status AS active_status,
    r.appointment_id,
    r.type,
    r.reason
  FROM ranked r
  WHERE r.rn = 1
  ORDER BY r.scheduled_at DESC
  LIMIT 500;
END;
$$;

REVOKE ALL ON FUNCTION public.get_doctor_patients(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_doctor_patients(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_video_appointments()
RETURNS TABLE (
  id uuid,
  patient_id uuid,
  doctor_id uuid,
  hospital_id uuid,
  scheduled_at timestamptz,
  day date,
  duration_min int,
  type public.consultation_type,
  status public.appointment_status,
  token_number int,
  reason text,
  cancel_reason text,
  created_at timestamptz,
  doctor_name text,
  patient_name text,
  specialty text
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
    a.id,
    a.patient_id,
    a.doctor_id,
    a.hospital_id,
    a.scheduled_at,
    a.day,
    a.duration_min,
    a.type,
    a.status,
    a.token_number,
    a.reason,
    a.cancel_reason,
    a.created_at,
    dp.full_name AS doctor_name,
    pp.full_name AS patient_name,
    d.specialty
  FROM public.appointments a
  JOIN public.doctors d ON d.id = a.doctor_id
  JOIN public.profiles dp ON dp.id = d.profile_id
  JOIN public.profiles pp ON pp.id = a.patient_id
  WHERE a.type = 'video'
    AND a.status NOT IN ('cancelled', 'no_show')
    AND (a.patient_id = auth.uid() OR d.profile_id = auth.uid())
  ORDER BY a.scheduled_at ASC
  LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_video_appointments() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_my_video_appointments() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_prescriptions()
RETURNS TABLE (
  id uuid,
  appointment_id uuid,
  patient_id uuid,
  doctor_id uuid,
  status text,
  notes text,
  created_at timestamptz,
  doctor_name text,
  doctor_specialty text,
  items jsonb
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
    pr.id,
    pr.appointment_id,
    pr.patient_id,
    pr.doctor_id,
    pr.status,
    pr.notes,
    pr.created_at,
    dp.full_name AS doctor_name,
    d.specialty AS doctor_specialty,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', pi.id,
          'medicine_id', pi.medicine_id,
          'dosage', pi.dosage,
          'frequency', pi.frequency,
          'duration_days', pi.duration_days,
          'instructions', pi.instructions,
          'medicine', jsonb_build_object('name', m.name, 'generic_name', m.generic_name)
        )
        ORDER BY pi.id
      )
      FROM public.prescription_items pi
      LEFT JOIN public.medicines m ON m.id = pi.medicine_id
      WHERE pi.prescription_id = pr.id
    ), '[]'::jsonb) AS items
  FROM public.prescriptions pr
  JOIN public.doctors d ON d.id = pr.doctor_id
  JOIN public.profiles dp ON dp.id = d.profile_id
  WHERE pr.patient_id = auth.uid()
  ORDER BY pr.created_at DESC
  LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_prescriptions() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_my_prescriptions() TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Blood Requests & Organ Recipients Write Boundary Convergence
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS blood_requests_write ON public.blood_requests;
DROP POLICY IF EXISTS blood_requests_update ON public.blood_requests;
REVOKE INSERT, UPDATE, DELETE ON public.blood_requests FROM authenticated, anon;

CREATE OR REPLACE FUNCTION public.create_blood_bank_request(
  p_patient_name text,
  p_blood_group public.blood_group,
  p_units int,
  p_urgency public.urgency_level DEFAULT 'standard',
  p_needed_by timestamptz DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS public.blood_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role public.app_role;
  v_hospital_id uuid := NULL;
  v_result public.blood_requests%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  v_role := public.current_role();
  IF v_role NOT IN ('blood_bank', 'hospital', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'authorized blood bank, hospital, or administrator access required';
  END IF;

  IF nullif(trim(coalesce(p_patient_name, '')), '') IS NULL THEN
    RAISE EXCEPTION 'patient name is required';
  END IF;

  IF p_units IS NULL OR p_units < 1 OR p_units > 50 THEN
    RAISE EXCEPTION 'units must be between 1 and 50';
  END IF;

  IF p_needed_by IS NOT NULL AND p_needed_by <= now() THEN
    RAISE EXCEPTION 'needed-by time must be in the future';
  END IF;

  IF v_role = 'blood_bank' AND NOT EXISTS (
    SELECT 1 FROM public.blood_banks b
    WHERE b.owner_id = auth.uid() AND b.verification = 'verified'
  ) THEN
    RAISE EXCEPTION 'verified blood bank required';
  END IF;

  IF v_role = 'hospital' THEN
    SELECT h.id INTO v_hospital_id
    FROM public.hospitals h
    WHERE h.owner_id = auth.uid() AND h.verification = 'verified'
    LIMIT 1;
    IF v_hospital_id IS NULL THEN
      RAISE EXCEPTION 'verified hospital required';
    END IF;
  END IF;

  INSERT INTO public.blood_requests (
    requester_id, hospital_id, patient_name, blood_group, units, urgency, status, needed_by, notes
  ) VALUES (
    auth.uid(), v_hospital_id, trim(p_patient_name), p_blood_group, p_units, p_urgency, 'open', p_needed_by, nullif(trim(coalesce(p_notes, '')), '')
  )
  RETURNING * INTO v_result;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    'blood_request.created',
    'blood_requests',
    v_result.id::text,
    jsonb_build_object('blood_group', v_result.blood_group, 'units', v_result.units, 'urgency', v_result.urgency)
  );

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.create_blood_bank_request(text, public.blood_group, int, public.urgency_level, timestamptz, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.create_blood_bank_request(text, public.blood_group, int, public.urgency_level, timestamptz, text) TO authenticated;

DROP POLICY IF EXISTS organ_recipients_insert ON public.organ_recipients;
DROP POLICY IF EXISTS organ_recipients_update ON public.organ_recipients;
REVOKE INSERT, UPDATE, DELETE ON public.organ_recipients FROM authenticated, anon;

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
  p_profile_id uuid DEFAULT NULL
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
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  v_role := public.current_role();
  IF v_role NOT IN ('organ_authority', 'hospital', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'authorized clinical coordinator or organ authority access required';
  END IF;

  IF p_profile_id IS NOT NULL THEN
    SELECT id INTO v_target_profile_id FROM public.profiles WHERE id = p_profile_id;
  ELSIF nullif(trim(coalesce(p_digital_health_id, '')), '') IS NOT NULL THEN
    SELECT id INTO v_target_profile_id
    FROM public.profiles
    WHERE upper(digital_health_id) = upper(trim(p_digital_health_id));
  ELSE
    RAISE EXCEPTION 'patient digital health ID or profile ID is required';
  END IF;

  IF v_target_profile_id IS NULL THEN
    RAISE EXCEPTION 'recipient patient profile not found';
  END IF;

  IF v_role = 'hospital' THEN
    SELECT h.id INTO v_hospital_id
    FROM public.hospitals h
    WHERE h.owner_id = auth.uid()
      AND h.verification = 'verified'
      AND (p_hospital_id IS NULL OR h.id = p_hospital_id)
    LIMIT 1;
    IF v_hospital_id IS NULL THEN
      RAISE EXCEPTION 'verified hospital ownership required';
    END IF;
  END IF;

  INSERT INTO public.organ_recipients (
    profile_id, hospital_id, blood_group, hla, organ_needed, urgency, diagnosis, age, city, status
  ) VALUES (
    v_target_profile_id,
    v_hospital_id,
    p_blood_group,
    COALESCE(p_hla, '[]'::jsonb),
    p_organ_needed,
    p_urgency,
    nullif(trim(coalesce(p_diagnosis, '')), ''),
    p_age,
    nullif(trim(coalesce(p_city, '')), ''),
    'waiting'
  )
  RETURNING * INTO v_result;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    'organ_recipient.registered',
    'organ_recipients',
    v_result.id::text,
    jsonb_build_object(
      'recipient_profile_id', v_target_profile_id,
      'organ_needed', v_result.organ_needed,
      'urgency', v_result.urgency,
      'hospital_id', v_hospital_id
    )
  );

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.register_organ_recipient(
  public.blood_group, public.organ_type, public.urgency_level, jsonb, int, text, text, uuid, text, uuid
) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.register_organ_recipient(
  public.blood_group, public.organ_type, public.urgency_level, jsonb, int, text, text, uuid, text, uuid
) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. AI Edge Function Per-User Rate Limiting
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_rate_limits (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  task text NOT NULL,
  window_start timestamptz NOT NULL,
  request_count int NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, task, window_start)
);

ALTER TABLE public.ai_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_rate_limits FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.consume_ai_rate_limit(
  p_task text,
  p_limit int DEFAULT 30,
  p_window_seconds int DEFAULT 3600
)
RETURNS TABLE (allowed boolean, remaining int, reset_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_window_start timestamptz;
  v_count int;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  IF p_limit < 1 OR p_window_seconds < 60 THEN
    RAISE EXCEPTION 'invalid rate-limit configuration';
  END IF;

  v_window_start := to_timestamp(
    floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds
  );

  INSERT INTO public.ai_rate_limits (user_id, task, window_start, request_count)
  VALUES (auth.uid(), left(trim(coalesce(p_task, 'default')), 64), v_window_start, 1)
  ON CONFLICT (user_id, task, window_start)
  DO UPDATE SET request_count = public.ai_rate_limits.request_count + 1
  RETURNING request_count INTO v_count;

  RETURN QUERY SELECT
    (v_count <= p_limit) AS allowed,
    GREATEST(0, p_limit - v_count) AS remaining,
    (v_window_start + make_interval(secs => p_window_seconds)) AS reset_at;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_ai_rate_limit(text, int, int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.consume_ai_rate_limit(text, int, int) TO authenticated;
