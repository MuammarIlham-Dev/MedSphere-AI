-- 0047_medical_rag_sessions.sql
-- Persistent user-owned medical RAG triage sessions + atomic booking helper for AegisRAG adapter

CREATE TABLE IF NOT EXISTS public.medical_rag_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  aegis_session_id text NOT NULL UNIQUE,
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  dependent_id uuid REFERENCES public.patient_dependents(id) ON DELETE SET NULL,
  subject_label text NOT NULL DEFAULT 'Self',
  chief_complaint text,
  status text NOT NULL DEFAULT 'NEEDS_INTAKE'
    CHECK (status IN ('NEEDS_INTAKE', 'EMERGENCY_ESCALATION', 'TRIAGE_COMPLETE', 'EVIDENCE_ONLY_LLM_UNAVAILABLE')),
  urgency text NOT NULL DEFAULT 'routine'
    CHECK (urgency IN ('emergency', 'urgent', 'routine', 'self_care_info')),
  progress_pct smallint NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  recommended_specialties text[] NOT NULL DEFAULT '{}'::text[],
  last_turn_summary text,
  intake_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_medical_rag_sessions_owner
  ON public.medical_rag_sessions(owner_id, updated_at DESC);

ALTER TABLE public.medical_rag_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS medical_rag_sessions_select_own ON public.medical_rag_sessions;
CREATE POLICY medical_rag_sessions_select_own ON public.medical_rag_sessions
  FOR SELECT USING (owner_id = auth.uid());

DROP POLICY IF EXISTS medical_rag_sessions_insert_own ON public.medical_rag_sessions;
CREATE POLICY medical_rag_sessions_insert_own ON public.medical_rag_sessions
  FOR INSERT WITH CHECK (
    owner_id = auth.uid()
    AND (
      dependent_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.patient_dependents pd
        WHERE pd.id = dependent_id AND pd.guardian_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS medical_rag_sessions_update_own ON public.medical_rag_sessions;
CREATE POLICY medical_rag_sessions_update_own ON public.medical_rag_sessions
  FOR UPDATE
  USING (owner_id = auth.uid())
  WITH CHECK (
    owner_id = auth.uid()
    AND (
      dependent_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.patient_dependents pd
        WHERE pd.id = dependent_id AND pd.guardian_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS medical_rag_sessions_delete_own ON public.medical_rag_sessions;
CREATE POLICY medical_rag_sessions_delete_own ON public.medical_rag_sessions
  FOR DELETE USING (owner_id = auth.uid());

-- Atomic server-to-server appointment booking RPC for aegis-doctors-adapter (service_role only)
CREATE OR REPLACE FUNCTION public.aegis_book_appointment(
  p_session_id text,
  p_doctor_id uuid,
  p_scheduled_at timestamptz,
  p_type public.consultation_type DEFAULT 'clinic',
  p_pre_visit_note text DEFAULT NULL
)
RETURNS TABLE (
  appointment_id uuid,
  doctor_id uuid,
  doctor_name text,
  specialty text,
  clinic_name text,
  scheduled_at timestamptz,
  mode text,
  token_number int
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
  v_dependent_id uuid;
  v_hospital_id uuid;
  v_doc_profile uuid;
  v_doc_name text;
  v_specialty text;
  v_clinic_name text;
  v_fee numeric(10,2);
  v_duration int := 15;
  v_next_token int;
  v_apt_id uuid;
  v_requested_day date := (p_scheduled_at AT TIME ZONE 'utc')::date;
  v_dhaka_time time := (p_scheduled_at AT TIME ZONE 'Asia/Dhaka')::time;
  v_dhaka_dow int := extract(dow FROM p_scheduled_at AT TIME ZONE 'Asia/Dhaka');
BEGIN
  SELECT s.owner_id, s.dependent_id
  INTO v_owner_id, v_dependent_id
  FROM public.medical_rag_sessions s
  WHERE s.aegis_session_id = p_session_id;

  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'RAG_SESSION_NOT_FOUND';
  END IF;

  IF p_scheduled_at <= now() THEN
    RAISE EXCEPTION 'SLOT_NOT_AVAILABLE';
  END IF;

  SELECT d.hospital_id, d.profile_id, p.full_name, d.specialty, COALESCE(h.name, 'MedSphere Partner Clinic'), d.consultation_fee
  INTO v_hospital_id, v_doc_profile, v_doc_name, v_specialty, v_clinic_name, v_fee
  FROM public.doctors d
  JOIN public.profiles p ON p.id = d.profile_id
  LEFT JOIN public.hospitals h ON h.id = d.hospital_id
  WHERE d.id = p_doctor_id
    AND public.doctor_verification_eligible(d.id)
    AND ((p_type = 'video' AND d.video_enabled) OR (p_type = 'clinic' AND d.clinic_enabled));

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DOCTOR_NOT_AVAILABLE';
  END IF;

  SELECT COALESCE(s.slot_minutes, 15)
  INTO v_duration
  FROM public.doctor_schedules s
  WHERE s.doctor_id = p_doctor_id
    AND s.is_active
    AND s.type = p_type
    AND s.weekday = v_dhaka_dow
    AND v_dhaka_time >= s.start_time
    AND (v_dhaka_time + make_interval(mins => COALESCE(s.slot_minutes, 15)))::time <= s.end_time
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SLOT_NOT_AVAILABLE';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_doctor_id::text || ':' || v_requested_day::text, 0));

  IF EXISTS (
    SELECT 1 FROM public.appointments a
    WHERE a.doctor_id = p_doctor_id
      AND a.status NOT IN ('cancelled', 'no_show')
      AND tstzrange(a.scheduled_at, a.scheduled_at + make_interval(mins => a.duration_min), '[)')
          && tstzrange(p_scheduled_at, p_scheduled_at + make_interval(mins => v_duration), '[)')
  ) THEN
    RAISE EXCEPTION 'SLOT_ALREADY_BOOKED';
  END IF;

  SELECT COALESCE(MAX(a.token_number), 0) + 1 INTO v_next_token
  FROM public.appointments a
  WHERE a.doctor_id = p_doctor_id AND a.day = v_requested_day;

  INSERT INTO public.appointments (
    patient_id, doctor_id, hospital_id, scheduled_at, duration_min, type, status, token_number, reason, amount_charged, dependent_id, intake_json
  ) VALUES (
    v_owner_id,
    p_doctor_id,
    v_hospital_id,
    p_scheduled_at,
    v_duration,
    p_type,
    'booked',
    v_next_token,
    NULLIF(left(trim(COALESCE(p_pre_visit_note, '')), 500), ''),
    v_fee,
    v_dependent_id,
    jsonb_build_object(
      'source', 'aegis_rag',
      'aegis_session_id', p_session_id,
      'pre_visit_note', NULLIF(left(trim(COALESCE(p_pre_visit_note, '')), 500), '')
    )
  ) RETURNING id INTO v_apt_id;

  IF v_doc_profile IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, data, priority)
    VALUES (
      v_doc_profile,
      'appointment.booked',
      'New AI-triaged appointment booked',
      'A patient booked Token #' || v_next_token || ' for ' || to_char(p_scheduled_at AT TIME ZONE 'Asia/Dhaka', 'DD Mon HH24:MI') || '.',
      jsonb_build_object('appointment_id', v_apt_id, 'route', '/app/doctor'),
      'normal'
    );
  END IF;

  RETURN QUERY SELECT
    v_apt_id,
    p_doctor_id,
    v_doc_name,
    v_specialty,
    v_clinic_name,
    p_scheduled_at,
    CASE WHEN p_type = 'video' THEN 'telehealth' ELSE 'in_person' END,
    v_next_token;
END;
$$;

REVOKE ALL ON FUNCTION public.aegis_book_appointment(text, uuid, timestamptz, public.consultation_type, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aegis_book_appointment(text, uuid, timestamptz, public.consultation_type, text) TO service_role;
