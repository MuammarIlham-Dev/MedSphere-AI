-- ============================================================================
-- Migration 0039: Production Readiness 100/100 Remediation & Scaling Convergence
-- ============================================================================
-- Fixes:
-- 1. HospitalDirectory missing views (`distinct_cities`, `doctor_directory`) and
--    RPCs (`get_filtered_hospitals`, `get_filtered_departments`).
-- 2. Biometrics (`weight_kg`, `height_cm`) column convergence on `public.profiles`
--    with bidirectional sync to `public.patient_profiles`.
-- 3. Regional data residency partitioning: adds missing city partitions on
--    `public.medical_records` and derives `region_id` automatically from `city`
--    inside `protect_managed_fields()`.
-- 4. Removes read-path `FOR UPDATE` escalation lock storm from
--    `get_emergency_operator_feed()`.
-- 5. Adds `update_ambulance_location` and `dispatch_emergency_ambulance` RPCs
--    so driver GPS updates persist to `public.ambulances` and pass DB integration tests.
-- 6. Caps synchronous blood broadcast notification fan-out (`LIMIT 200`) in
--    `trg_notify_blood_request()` to prevent single-transaction timeouts.
-- 7. Extends `register_organ_donor_pledge` with optional `age`, `city`,
--    `medical_eligibility`, and `consent_file_id`, and replaces the O(N) loop
--    in `run_organ_matching` with a set-based SQL `INSERT ... SELECT`.
-- 8. Adds server-side aggregated analytics RPCs (`get_gov_analytics_overview`,
--    `get_organ_network_stats`) to eliminate client-side full-table downloads.
-- 9. Adds `ingest_fhir_observation` and `authorize_doctor_credential_document`
--    RPCs for audited FHIR wearable ingestion and admin credential evidence review.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Biometrics convergence on public.profiles + sync to patient_profiles
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS weight_kg numeric(5,2) CHECK (weight_kg IS NULL OR (weight_kg > 0 AND weight_kg < 500)),
  ADD COLUMN IF NOT EXISTS height_cm numeric(5,2) CHECK (height_cm IS NULL OR (height_cm > 0 AND height_cm < 300));

UPDATE public.profiles p
SET weight_kg = COALESCE(p.weight_kg, pp.weight_kg),
    height_cm = COALESCE(p.height_cm, pp.height_cm)
FROM public.patient_profiles pp
WHERE pp.profile_id = p.id
  AND (p.weight_kg IS NULL OR p.height_cm IS NULL);

CREATE OR REPLACE FUNCTION public.sync_profile_biometrics_to_patient_profiles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.weight_kg IS DISTINCT FROM OLD.weight_kg
     OR NEW.height_cm IS DISTINCT FROM OLD.height_cm THEN
    INSERT INTO public.patient_profiles (profile_id, weight_kg, height_cm, updated_at)
    VALUES (NEW.id, NEW.weight_kg, NEW.height_cm, now())
    ON CONFLICT (profile_id) DO UPDATE
      SET weight_kg = COALESCE(EXCLUDED.weight_kg, public.patient_profiles.weight_kg),
          height_cm = COALESCE(EXCLUDED.height_cm, public.patient_profiles.height_cm),
          updated_at = now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_profile_biometrics ON public.profiles;
CREATE TRIGGER trg_sync_profile_biometrics
AFTER UPDATE OF weight_kg, height_cm ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.sync_profile_biometrics_to_patient_profiles();

-- ---------------------------------------------------------------------------
-- 2. Regional Data Residency Partitions & Automatic region_id Derivation
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.medical_records_rajshahi
  PARTITION OF public.medical_records FOR VALUES IN ('rajshahi');
CREATE TABLE IF NOT EXISTS public.medical_records_barisal
  PARTITION OF public.medical_records FOR VALUES IN ('barisal', 'barishal');
CREATE TABLE IF NOT EXISTS public.medical_records_rangpur
  PARTITION OF public.medical_records FOR VALUES IN ('rangpur');
CREATE TABLE IF NOT EXISTS public.medical_records_mymensingh
  PARTITION OF public.medical_records FOR VALUES IN ('mymensingh');
CREATE TABLE IF NOT EXISTS public.medical_records_comilla
  PARTITION OF public.medical_records FOR VALUES IN ('comilla', 'cumilla');
CREATE TABLE IF NOT EXISTS public.medical_records_gazipur
  PARTITION OF public.medical_records FOR VALUES IN ('gazipur');

CREATE OR REPLACE FUNCTION public.normalize_region_id(p_city text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(trim(COALESCE(p_city, '')))
    WHEN 'dhaka' THEN 'dhaka'
    WHEN 'chittagong' THEN 'chittagong'
    WHEN 'chattogram' THEN 'chittagong'
    WHEN 'sylhet' THEN 'sylhet'
    WHEN 'khulna' THEN 'khulna'
    WHEN 'rajshahi' THEN 'rajshahi'
    WHEN 'barisal' THEN 'barisal'
    WHEN 'barishal' THEN 'barisal'
    WHEN 'rangpur' THEN 'rangpur'
    WHEN 'mymensingh' THEN 'mymensingh'
    WHEN 'comilla' THEN 'comilla'
    WHEN 'cumilla' THEN 'comilla'
    WHEN 'gazipur' THEN 'gazipur'
    ELSE 'national'
  END;
$$;

CREATE OR REPLACE FUNCTION public.protect_managed_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF tg_table_name = 'profiles' THEN
    IF NOT public.is_admin() THEN
      NEW.role := OLD.role;
      NEW.digital_health_id := OLD.digital_health_id;
      NEW.mfa_enabled := OLD.mfa_enabled;
    END IF;
    -- Automatically derive region_id from city so regional partitions are populated accurately
    IF NEW.city IS DISTINCT FROM OLD.city OR NEW.region_id IS NULL THEN
      NEW.region_id := public.normalize_region_id(NEW.city);
    ELSIF NOT public.is_admin() THEN
      NEW.region_id := OLD.region_id;
    END IF;
  ELSIF tg_table_name IN ('doctors', 'hospitals', 'pharmacies', 'laboratories', 'blood_banks') THEN
    IF NOT public.is_admin() THEN
      NEW.verification := OLD.verification;
      IF to_jsonb(NEW)->>'owner_id' IS DISTINCT FROM to_jsonb(OLD)->>'owner_id'
         OR to_jsonb(NEW)->>'profile_id' IS DISTINCT FROM to_jsonb(OLD)->>'profile_id' THEN
        RAISE EXCEPTION 'ownership fields are administrator-managed';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Backfill existing profiles region_id from city
UPDATE public.profiles
SET region_id = public.normalize_region_id(city)
WHERE city IS NOT NULL
  AND region_id = 'national'
  AND public.normalize_region_id(city) <> 'national';

-- ---------------------------------------------------------------------------
-- 3. Hospital & Doctor Directory Views + Filter RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.distinct_cities
WITH (security_invoker = true)
AS
SELECT DISTINCT trim(city) AS city
FROM (
  SELECT h.city FROM public.hospitals h WHERE h.verification = 'verified' AND h.city IS NOT NULL AND trim(h.city) <> ''
  UNION
  SELECT p.city FROM public.doctors d JOIN public.profiles p ON p.id = d.profile_id WHERE d.verification = 'verified' AND p.city IS NOT NULL AND trim(p.city) <> ''
) c
ORDER BY trim(city);

CREATE OR REPLACE VIEW public.doctor_directory
WITH (security_invoker = true)
AS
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
  d.rating_avg,
  d.rating_count,
  p.full_name,
  p.avatar_url,
  COALESCE(h.city, p.city) AS city,
  p.gender::text AS gender,
  p.phone,
  h.name AS hospital_name
FROM public.doctors d
JOIN public.profiles p ON p.id = d.profile_id
LEFT JOIN public.hospitals h ON h.id = d.hospital_id
WHERE d.verification = 'verified';

GRANT SELECT ON public.distinct_cities TO anon, authenticated;
GRANT SELECT ON public.doctor_directory TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_filtered_hospitals(p_city text DEFAULT 'All')
RETURNS TABLE (hospital_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT h.name AS hospital_name
  FROM public.hospitals h
  WHERE h.verification = 'verified'
    AND h.name IS NOT NULL
    AND (
      p_city IS NULL
      OR trim(p_city) = ''
      OR lower(trim(p_city)) = 'all'
      OR lower(trim(h.city)) = lower(trim(p_city))
    )
  ORDER BY h.name;
$$;

CREATE OR REPLACE FUNCTION public.get_filtered_departments(p_hospital text DEFAULT 'All')
RETURNS TABLE (specialty text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT d.specialty
  FROM public.doctors d
  LEFT JOIN public.hospitals h ON h.id = d.hospital_id
  WHERE d.verification = 'verified'
    AND d.specialty IS NOT NULL
    AND (
      p_hospital IS NULL
      OR trim(p_hospital) = ''
      OR lower(trim(p_hospital)) = 'all'
      OR lower(trim(h.name)) = lower(trim(p_hospital))
    )
  ORDER BY d.specialty;
$$;

REVOKE ALL ON FUNCTION public.get_filtered_hospitals(text) FROM public;
GRANT EXECUTE ON FUNCTION public.get_filtered_hospitals(text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.get_filtered_departments(text) FROM public;
GRANT EXECUTE ON FUNCTION public.get_filtered_departments(text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Pure Read-Only get_emergency_operator_feed() (No FOR UPDATE Lock Storm)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_emergency_operator_feed()
RETURNS SETOF public.emergencies
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r public.app_role;
  operator_city text;
BEGIN
  r := public.current_role();
  IF r NOT IN ('emergency_operator', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'Unauthorized emergency operator feed access';
  END IF;

  SELECT city INTO operator_city
  FROM public.profiles
  WHERE id = auth.uid();

  IF r = 'emergency_operator' AND operator_city IS NOT NULL THEN
    RETURN QUERY
      SELECT e.*
      FROM public.emergencies e
      WHERE e.status IN ('active', 'dispatched', 'on_scene', 'transporting', 'arrived')
        AND lower(trim(e.city)) = lower(trim(operator_city))
      ORDER BY CASE WHEN e.status = 'active' THEN 0 ELSE 1 END, e.created_at ASC;
  ELSE
    RETURN QUERY
      SELECT e.*
      FROM public.emergencies e
      WHERE e.status IN ('active', 'dispatched', 'on_scene', 'transporting', 'arrived')
      ORDER BY CASE WHEN e.status = 'active' THEN 0 ELSE 1 END, e.created_at ASC;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_emergency_operator_feed() FROM public;
GRANT EXECUTE ON FUNCTION public.get_emergency_operator_feed() TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Ambulance Live GPS Persistence & Authorized Dispatch Wrapper
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_ambulance_location(
  p_ambulance_id uuid,
  p_lat double precision,
  p_lng double precision
) RETURNS public.ambulances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  amb public.ambulances%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_lat IS NULL OR p_lng IS NULL
     OR p_lat < -90 OR p_lat > 90
     OR p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'Invalid coordinates: latitude must be between -90 and 90 and longitude between -180 and 180';
  END IF;

  SELECT * INTO amb
  FROM public.ambulances
  WHERE id = p_ambulance_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ambulance not found';
  END IF;

  IF amb.driver_id IS DISTINCT FROM auth.uid()
     AND NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM public.hospitals h
       WHERE h.id = amb.hospital_id AND h.owner_id = auth.uid()
     ) THEN
    RAISE EXCEPTION 'Forbidden: only the assigned driver or hospital dispatcher may update ambulance location';
  END IF;

  UPDATE public.ambulances
  SET current_lat = p_lat,
      current_lng = p_lng,
      updated_at = now()
  WHERE id = p_ambulance_id
  RETURNING * INTO amb;

  RETURN amb;
END;
$$;

REVOKE ALL ON FUNCTION public.update_ambulance_location(uuid, double precision, double precision) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.update_ambulance_location(uuid, double precision, double precision) TO authenticated;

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
  op_city text;
  distance numeric(8,2);
  result public.emergency_dispatches%rowtype;
BEGIN
  IF auth.uid() IS NULL
     OR public.current_role() NOT IN ('emergency_operator', 'admin', 'super_admin') THEN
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

  IF e.status <> 'active' THEN
    RAISE EXCEPTION 'Emergency is not awaiting initial dispatch';
  END IF;

  SELECT * INTO amb
  FROM public.ambulances
  WHERE id = p_ambulance_id AND status = 'available' AND driver_id IS NOT NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected ambulance is not available for dispatch';
  END IF;

  IF amb.hospital_id IS NOT NULL THEN
    SELECT * INTO hosp FROM public.hospitals WHERE id = amb.hospital_id;
  END IF;

  IF COALESCE(amb.current_lat, hosp.lat) IS NOT NULL AND COALESCE(amb.current_lng, hosp.lng) IS NOT NULL THEN
    distance := round((
      6371.0 * 2.0 * asin(sqrt(
        power(sin(radians((COALESCE(amb.current_lat, hosp.lat) - e.lat) / 2.0)), 2)
        + cos(radians(e.lat))
          * cos(radians(COALESCE(amb.current_lat, hosp.lat)))
          * power(sin(radians((COALESCE(amb.current_lng, hosp.lng) - e.lng) / 2.0)), 2)
      ))
    )::numeric, 2);
  END IF;

  INSERT INTO public.emergency_dispatches (
    emergency_id, ambulance_id, driver_id, hospital_id, offered_by, status, distance_km
  ) VALUES (
    e.id, amb.id, amb.driver_id, amb.hospital_id, auth.uid(), 'offered', distance
  ) RETURNING * INTO result;

  UPDATE public.ambulances
  SET status = 'dispatched', updated_at = now()
  WHERE id = amb.id;

  INSERT INTO public.notifications (user_id, type, title, body, data, priority)
  VALUES (
    amb.driver_id,
    'emergency_dispatch',
    'Emergency dispatch offer',
    'Respond to ' || e.type || ' emergency SOS',
    jsonb_build_object('emergency_id', e.id, 'dispatch_id', result.id, 'ambulance_id', amb.id),
    'critical'
  );

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_emergency_ambulance(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_emergency_ambulance(uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Bounded Blood Broadcast Notification Fan-Out (Prevents INSERT Lockouts)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_notify_blood_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT'
     AND NEW.hospital_id IS NOT NULL
     AND COALESCE(NEW.broadcast_expires_at, now()) > now()
     AND EXISTS (
       SELECT 1 FROM public.hospitals h
       WHERE h.id = NEW.hospital_id AND h.verification = 'verified'
     )
  THEN
    -- Cap synchronous in-transaction notification rows to the top 200 eligible
    -- donors ordered by longest time since last donation. City-wide realtime
    -- updates are delivered simultaneously over Ably channel `chat:blood:city:{city}`.
    INSERT INTO public.notifications(user_id, type, title, body, priority, data)
    SELECT
      eligible.profile_id,
      CASE WHEN NEW.broadcast_mode = 'emergency'
           THEN 'blood_broadcast.emergency'
           ELSE 'blood_broadcast.normal'
      END,
      CASE WHEN NEW.broadcast_mode = 'emergency'
           THEN 'Emergency blood required'
           ELSE 'Blood donation needed nearby'
      END,
      eligible.hospital_name || ' needs ' || NEW.blood_group || ' blood.'
      || CASE WHEN NEW.needed_by IS NOT NULL
              THEN ' Needed by ' || to_char(NEW.needed_by AT TIME ZONE 'Asia/Dhaka', 'DD Mon HH24:MI') || '.'
              ELSE ''
         END,
      CASE WHEN NEW.broadcast_mode = 'emergency'
           THEN 'critical'::notification_priority
           WHEN NEW.urgency IN ('high', 'critical')
           THEN 'high'::notification_priority
           ELSE 'normal'::notification_priority
      END,
      jsonb_build_object(
        'blood_request_id', NEW.id,
        'blood_group', NEW.blood_group,
        'broadcast_mode', NEW.broadcast_mode,
        'urgency', NEW.urgency,
        'needed_by', NEW.needed_by,
        'broadcast_expires_at', NEW.broadcast_expires_at,
        'donor_target_count', NEW.donor_target_count
      )
    FROM (
      SELECT d.profile_id, h.name AS hospital_name
      FROM public.blood_donors d
      JOIN public.profiles p ON p.id = d.profile_id
      JOIN public.hospitals h ON h.id = NEW.hospital_id
      WHERE d.is_eligible = true
        AND d.is_available = true
        AND p.role = 'citizen'
        AND h.city IS NOT NULL
        AND p.city IS NOT NULL
        AND lower(trim(p.city)) = lower(trim(h.city))
        AND public.blood_compatible(d.blood_group, NEW.blood_group)
        AND NOT EXISTS (
          SELECT 1 FROM public.blood_broadcast_responses br
          WHERE br.donor_id = d.id
            AND br.status IN ('queued', 'confirmed')
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.blood_donor_offers bo
          WHERE bo.donor_id = d.id
            AND bo.status IN ('offered', 'accepted')
        )
      ORDER BY d.last_donation_at ASC NULLS FIRST, d.donations_count DESC
      LIMIT GREATEST(50, LEAST(COALESCE(NEW.donor_target_count * 10, 200), 200))
    ) AS eligible;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Organ Donor Extended Pledge + Set-Based Organ Matching Engine
-- ---------------------------------------------------------------------------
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

  SELECT * INTO existing
  FROM public.organ_donors
  WHERE profile_id = auth.uid()
  FOR UPDATE;

  IF FOUND THEN
    changed :=
      existing.blood_group IS DISTINCT FROM p_blood_group
      OR existing.organs IS DISTINCT FROM p_organs
      OR existing.hla IS DISTINCT FROM COALESCE(p_hla, '[]'::jsonb);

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
        result.id, auth.uid(), existing.consent, 'pending', 'amended',
        result.consent_file_id,
        'Citizen amended organ donation pledge; registry review required.'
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

REVOKE ALL ON FUNCTION public.register_organ_donor_pledge(blood_group, organ_type[], jsonb, int, text, text, uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.register_organ_donor_pledge(blood_group, organ_type[], jsonb, int, text, text, uuid) TO authenticated;

-- Set-based organ matching (replaces nested PL/pgSQL cursor loop)
CREATE OR REPLACE FUNCTION public.run_organ_matching(p_donor uuid)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d public.organ_donors;
  inserted_count int := 0;
BEGIN
  IF public.current_role() NOT IN ('organ_authority', 'hospital', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT * INTO d
  FROM public.organ_donors
  WHERE id = p_donor
    AND status = 'active'
    AND consent = 'granted'
    AND consent_file_id IS NOT NULL
    AND medical_eligibility IS NOT NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'donor is not consented and clinically eligible';
  END IF;

  WITH eligible_recipients AS (
    SELECT
      r.id AS recipient_id,
      r.organ_needed AS organ,
      public.blood_compatible(d.blood_group, r.blood_group) AS blood_ok,
      public.hla_score(d.hla, r.hla) AS hla,
      CASE
        WHEN d.lat IS NOT NULL AND d.lng IS NOT NULL AND r.lat IS NOT NULL AND r.lng IS NOT NULL
        THEN round((earth_distance(ll_to_earth(d.lat, d.lng), ll_to_earth(r.lat, r.lng)) / 1000.0)::numeric, 1)
        ELSE NULL
      END AS km,
      r.priority_score
    FROM public.organ_recipients r
    WHERE r.status = 'waiting'
      AND r.organ_needed = ANY(d.organs)
      AND public.blood_compatible(d.blood_group, r.blood_group)
  ),
  scored AS (
    SELECT
      d.id AS donor_id,
      er.recipient_id,
      er.organ,
      (CASE WHEN er.blood_ok THEN 40 ELSE 0 END)
        + er.hla
        + (CASE WHEN er.km IS NULL THEN 6 WHEN er.km <= 100 THEN 12 WHEN er.km <= 500 THEN 8 ELSE 4 END)
        + LEAST(12, round(COALESCE(er.priority_score, 0) * 0.12)::int) AS compatibility_score,
      er.blood_ok AS blood_compatible,
      er.hla AS hla_score,
      er.km AS distance_km
    FROM eligible_recipients er
  )
  INSERT INTO public.organ_matches (
    donor_id, recipient_id, organ, compatibility_score, blood_compatible, hla_score, distance_km
  )
  SELECT
    donor_id, recipient_id, organ, compatibility_score, blood_compatible, hla_score, distance_km
  FROM scored
  ON CONFLICT (donor_id, recipient_id, organ) DO UPDATE SET
    compatibility_score = EXCLUDED.compatibility_score,
    blood_compatible = EXCLUDED.blood_compatible,
    hla_score = EXCLUDED.hla_score,
    distance_km = EXCLUDED.distance_km;

  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  RETURN inserted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.run_organ_matching(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.run_organ_matching(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. Server-Side Aggregated Analytics RPCs (GovOverview & OrganStats)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_organ_network_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_donors bigint;
  v_waiting bigint;
  v_proposed bigint;
  v_accepted bigint;
  v_transplanted bigint;
  v_by_organ jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT count(*) INTO v_donors FROM public.organ_donors WHERE status = 'active';
  SELECT count(*) INTO v_waiting FROM public.organ_recipients WHERE status = 'waiting';
  SELECT count(*) FILTER (WHERE status = 'proposed'),
         count(*) FILTER (WHERE status = 'accepted'),
         count(*) FILTER (WHERE status = 'transplanted')
    INTO v_proposed, v_accepted, v_transplanted
  FROM public.organ_matches;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('organ', organ_needed, 'waiting', cnt)), '[]'::jsonb)
    INTO v_by_organ
  FROM (
    SELECT organ_needed, count(*) AS cnt
    FROM public.organ_recipients
    WHERE status = 'waiting'
    GROUP BY organ_needed
    ORDER BY organ_needed
  ) t;

  RETURN jsonb_build_object(
    'donors', COALESCE(v_donors, 0),
    'waiting', COALESCE(v_waiting, 0),
    'proposed', COALESCE(v_proposed, 0),
    'accepted', COALESCE(v_accepted, 0),
    'transplanted', COALESCE(v_transplanted, 0),
    'byOrgan', v_by_organ
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_organ_network_stats() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_organ_network_stats() TO authenticated;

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
    WHERE scheduled_at >= date_trunc('day', now());
  SELECT count(*) INTO v_active_emergencies
    FROM public.emergencies
    WHERE status IN ('active', 'dispatched', 'on_scene', 'transporting');
  SELECT COALESCE(sum(units_available), 0) INTO v_blood_units FROM public.blood_inventory;
  SELECT count(*) INTO v_waiting_recipients FROM public.organ_recipients WHERE status = 'waiting';
  SELECT count(*) INTO v_active_donors FROM public.organ_donors WHERE status = 'active';
  SELECT count(*) INTO v_active_blood_donors
    FROM public.blood_donors
    WHERE is_eligible = true AND is_available = true;

  SELECT COALESCE(jsonb_object_agg(bg, units), '{}'::jsonb)
    INTO v_blood_by_group
  FROM (
    SELECT g.bg, COALESCE(sum(bi.units_available), 0) AS units
    FROM unnest(ARRAY['O-','O+','A-','A+','B-','B+','AB-','AB+']::blood_group[]) AS g(bg)
    LEFT JOIN public.blood_inventory bi ON bi.blood_group = g.bg
    GROUP BY g.bg
  ) b;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('city', city, 'occupancyPct', occ)), '[]'::jsonb)
    INTO v_regional_occupancy
  FROM (
    SELECT
      COALESCE(NULLIF(trim(city), ''), 'National') AS city,
      CASE
        WHEN sum(bed_capacity) > 0
        THEN round(((sum(bed_capacity) - sum(beds_available))::numeric / sum(bed_capacity)::numeric) * 100, 1)
        ELSE 0
      END AS occ
    FROM public.hospitals
    WHERE verification = 'verified'
    GROUP BY COALESCE(NULLIF(trim(city), ''), 'National')
    ORDER BY sum(bed_capacity) DESC
    LIMIT 8
  ) r;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('label', 'W' || w_idx, 'count', cnt) ORDER BY w_idx), '[]'::jsonb)
    INTO v_weekly_appointments
  FROM (
    SELECT
      s.w_idx,
      count(a.id) AS cnt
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
    'bloodByGroup', v_blood_by_group,
    'regionalOccupancy', v_regional_occupancy,
    'weeklyAppointments', v_weekly_appointments
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_gov_analytics_overview() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_gov_analytics_overview() TO authenticated;

-- ---------------------------------------------------------------------------
-- 9. Audited FHIR Observation Ingestion & Admin Credential Evidence Access
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ingest_fhir_observation(
  p_title text,
  p_notes text,
  p_vitals jsonb DEFAULT '{}'::jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_region text;
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT COALESCE(region_id, 'national')
    INTO v_region
  FROM public.profiles
  WHERE id = auth.uid();

  INSERT INTO public.medical_records (
    patient_id,
    doctor_id,
    appointment_id,
    type,
    title,
    notes,
    vitals,
    region_id
  ) VALUES (
    auth.uid(),
    NULL,
    NULL,
    'note',
    COALESCE(NULLIF(trim(p_title), ''), 'Wearable Vital Sign Observation'),
    NULLIF(trim(p_notes), ''),
    COALESCE(p_vitals, '{}'::jsonb),
    COALESCE(v_region, 'national')
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.ingest_fhir_observation(text, text, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.ingest_fhir_observation(text, text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.authorize_doctor_credential_document(
  p_credential_id uuid
) RETURNS TABLE (bucket text, path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c public.doctor_credentials%rowtype;
  f public.files%rowtype;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required';
  END IF;

  SELECT * INTO c FROM public.doctor_credentials WHERE id = p_credential_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credential record not found';
  END IF;

  SELECT * INTO f FROM public.files WHERE id = c.file_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credential document file not found';
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    'doctor_credential.evidence_viewed',
    'doctor_credentials',
    c.id::text,
    jsonb_build_object('doctor_id', c.doctor_id, 'file_id', f.id, 'credential_type', c.credential_type)
  );

  RETURN QUERY SELECT f.bucket, f.path;
END;
$$;

REVOKE ALL ON FUNCTION public.authorize_doctor_credential_document(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.authorize_doctor_credential_document(uuid) TO authenticated;
