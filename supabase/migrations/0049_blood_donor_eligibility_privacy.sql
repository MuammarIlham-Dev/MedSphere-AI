-- 0049_blood_donor_eligibility_privacy.sql
-- 1. Citizen one-time last_donation_at onboarding + privacy opt-in toggles on blood_donors
-- 2. Dynamic 4-month eligibility calculation + automatic re-visibility for hospital broadcasts
-- 3. Hospital eligible donor directory RPC respecting citizen privacy toggles
-- 4. Non-PII emergency_reason on hospital blood broadcasts

ALTER TABLE public.blood_donors
  ADD COLUMN IF NOT EXISTS share_name_with_hospitals boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS share_phone_with_hospitals boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_donation_recorded_by_self boolean NOT NULL DEFAULT false;

ALTER TABLE public.blood_requests
  ADD COLUMN IF NOT EXISTS emergency_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'blood_requests_emergency_reason_len_check'
  ) THEN
    ALTER TABLE public.blood_requests
      ADD CONSTRAINT blood_requests_emergency_reason_len_check
      CHECK (emergency_reason IS NULL OR char_length(emergency_reason) <= 160);
  END IF;
END $$;

-- Authoritative dynamic eligibility check:
-- Eligible iff 4 months have passed since last_donation_at (or never donated),
-- no active blood-bank deferral exists, and no non-cooldown clinical block exists.
CREATE OR REPLACE FUNCTION public.is_blood_donor_currently_eligible(
  p_donor public.blood_donors,
  p_dhi text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_dhi text := p_dhi;
BEGIN
  IF p_donor.id IS NULL THEN
    RETURN false;
  END IF;

  IF p_donor.last_donation_at IS NOT NULL
     AND p_donor.last_donation_at > (current_date - interval '4 months')::date THEN
    RETURN false;
  END IF;

  IF v_dhi IS NULL THEN
    SELECT p.digital_health_id INTO v_dhi
    FROM public.profiles p
    WHERE p.id = p_donor.profile_id;
  END IF;

  IF v_dhi IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.blood_donor_deferrals df
    WHERE upper(df.donor_dhi) = upper(v_dhi)
      AND (
        df.deferral_type = 'permanent'
        OR df.eligible_after IS NULL
        OR df.eligible_after > current_date
      )
  ) THEN
    RETURN false;
  END IF;

  -- Respect manual operator suspension when no last_donation_at exists.
  IF p_donor.last_donation_at IS NULL AND p_donor.is_eligible IS DISTINCT FROM true THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

-- Protect blood_donor_history on both INSERT and UPDATE.
-- Citizens/volunteers may set last_donation_at ONCE during initial registration/setup
-- (when OLD.last_donation_at IS NULL and OLD.donation_count = 0), and cannot forge
-- donation_count or manually override is_eligible.
CREATE OR REPLACE FUNCTION public.protect_blood_donor_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dhi text;
  v_has_deferral boolean := false;
BEGIN
  -- Trusted SECURITY DEFINER RPCs run as the function owner rather than 'authenticated' or 'anon'.
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF public.current_role() IN ('citizen', 'volunteer') THEN
    SELECT digital_health_id INTO v_dhi
    FROM public.profiles
    WHERE id = NEW.profile_id;

    IF v_dhi IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.blood_donor_deferrals df
        WHERE upper(df.donor_dhi) = upper(v_dhi)
          AND (
            df.deferral_type = 'permanent'
            OR df.eligible_after IS NULL
            OR df.eligible_after > current_date
          )
      ) INTO v_has_deferral;
    END IF;

    IF NEW.last_donation_at IS NOT NULL THEN
      IF NEW.last_donation_at > current_date OR NEW.last_donation_at < date '1900-01-01' THEN
        RAISE EXCEPTION 'last donation date must be between 1900-01-01 and today';
      END IF;
    END IF;

    IF TG_OP = 'INSERT' THEN
      NEW.donation_count := 0;
      NEW.last_donation_recorded_by_self := (NEW.last_donation_at IS NOT NULL);
      NEW.is_eligible := (
        NOT v_has_deferral
        AND (
          NEW.last_donation_at IS NULL
          OR NEW.last_donation_at <= (current_date - interval '4 months')::date
        )
      );
      RETURN NEW;
    END IF;

    IF NEW.donation_count IS DISTINCT FROM OLD.donation_count THEN
      RAISE EXCEPTION 'clinical donation history is managed by authorized operators';
    END IF;

    IF NEW.last_donation_at IS DISTINCT FROM OLD.last_donation_at THEN
      IF OLD.last_donation_at IS NOT NULL OR OLD.donation_count > 0 THEN
        RAISE EXCEPTION 'last donation date can only be set once before verified donations';
      END IF;
      NEW.last_donation_recorded_by_self := true;
      NEW.is_eligible := (
        NOT v_has_deferral
        AND NEW.last_donation_at <= (current_date - interval '4 months')::date
      );
      RETURN NEW;
    END IF;

    IF NEW.is_eligible IS DISTINCT FROM OLD.is_eligible THEN
      RAISE EXCEPTION 'clinical donor eligibility is managed automatically and by authorized operators';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_protect_blood_donor_history ON public.blood_donors;
CREATE TRIGGER tr_protect_blood_donor_history
BEFORE INSERT OR UPDATE ON public.blood_donors
FOR EACH ROW EXECUTE FUNCTION public.protect_blood_donor_history();

-- RPC for citizens to register or update donor profile, privacy toggles, and one-time initial last_donation_at.
CREATE OR REPLACE FUNCTION public.save_my_blood_donor_profile(
  p_blood_group blood_group,
  p_is_available boolean DEFAULT true,
  p_last_donation_at date DEFAULT NULL,
  p_share_name_with_hospitals boolean DEFAULT false,
  p_share_phone_with_hospitals boolean DEFAULT false
)
RETURNS public.blood_donors
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.blood_donors%ROWTYPE;
  v_result public.blood_donors%ROWTYPE;
  v_dhi text;
  v_effective_last_donation date;
  v_recorded_by_self boolean;
  v_has_deferral boolean := false;
  v_eligible boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  IF p_last_donation_at IS NOT NULL THEN
    IF p_last_donation_at > current_date OR p_last_donation_at < date '1900-01-01' THEN
      RAISE EXCEPTION 'last donation date must be between 1900-01-01 and today';
    END IF;
  END IF;

  SELECT digital_health_id INTO v_dhi
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_dhi IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.blood_donor_deferrals df
      WHERE upper(df.donor_dhi) = upper(v_dhi)
        AND (
          df.deferral_type = 'permanent'
          OR df.eligible_after IS NULL
          OR df.eligible_after > current_date
        )
    ) INTO v_has_deferral;
  END IF;

  SELECT * INTO v_existing
  FROM public.blood_donors
  WHERE profile_id = auth.uid()
  FOR UPDATE;

  IF FOUND THEN
    IF p_last_donation_at IS NOT NULL AND p_last_donation_at IS DISTINCT FROM v_existing.last_donation_at THEN
      IF v_existing.last_donation_at IS NOT NULL OR v_existing.donation_count > 0 THEN
        RAISE EXCEPTION 'last donation date can only be set once before verified donations';
      END IF;
      v_effective_last_donation := p_last_donation_at;
      v_recorded_by_self := true;
    ELSE
      v_effective_last_donation := v_existing.last_donation_at;
      v_recorded_by_self := v_existing.last_donation_recorded_by_self;
    END IF;

    v_eligible := (
      NOT v_has_deferral
      AND (
        v_effective_last_donation IS NULL
        OR v_effective_last_donation <= (current_date - interval '4 months')::date
      )
      AND NOT (v_effective_last_donation IS NULL AND v_existing.is_eligible = false)
    );

    UPDATE public.blood_donors
    SET blood_group = p_blood_group,
        is_available = p_is_available,
        last_donation_at = v_effective_last_donation,
        last_donation_recorded_by_self = v_recorded_by_self,
        share_name_with_hospitals = COALESCE(p_share_name_with_hospitals, false),
        share_phone_with_hospitals = COALESCE(p_share_phone_with_hospitals, false),
        is_eligible = v_eligible
    WHERE id = v_existing.id
    RETURNING * INTO v_result;
  ELSE
    v_eligible := (
      NOT v_has_deferral
      AND (
        p_last_donation_at IS NULL
        OR p_last_donation_at <= (current_date - interval '4 months')::date
      )
    );

    INSERT INTO public.blood_donors (
      profile_id,
      blood_group,
      last_donation_at,
      donation_count,
      is_eligible,
      is_available,
      share_name_with_hospitals,
      share_phone_with_hospitals,
      last_donation_recorded_by_self
    )
    VALUES (
      auth.uid(),
      p_blood_group,
      p_last_donation_at,
      0,
      v_eligible,
      COALESCE(p_is_available, true),
      COALESCE(p_share_name_with_hospitals, false),
      COALESCE(p_share_phone_with_hospitals, false),
      (p_last_donation_at IS NOT NULL)
    )
    RETURNING * INTO v_result;
  END IF;

  RETURN v_result;
END;
$$;

-- Fetch donor profile with live computed eligibility and active medical deferral metadata.
CREATE OR REPLACE FUNCTION public.get_my_blood_donor_status()
RETURNS TABLE (
  id uuid,
  profile_id uuid,
  blood_group blood_group,
  last_donation_at date,
  donation_count int,
  is_eligible boolean,
  is_available boolean,
  share_name_with_hospitals boolean,
  share_phone_with_hospitals boolean,
  last_donation_recorded_by_self boolean,
  has_active_deferral boolean,
  deferral_type text,
  deferral_eligible_after date,
  deferral_reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_donor public.blood_donors%ROWTYPE;
  v_dhi text;
  v_def public.blood_donor_deferrals%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT * INTO v_donor
  FROM public.blood_donors d
  WHERE d.profile_id = auth.uid();

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT p.digital_health_id INTO v_dhi
  FROM public.profiles p
  WHERE p.id = auth.uid();

  IF v_dhi IS NOT NULL THEN
    SELECT df.* INTO v_def
    FROM public.blood_donor_deferrals df
    WHERE upper(df.donor_dhi) = upper(v_dhi)
      AND (
        df.deferral_type = 'permanent'
        OR df.eligible_after IS NULL
        OR df.eligible_after > current_date
      )
    ORDER BY df.created_at DESC
    LIMIT 1;
  END IF;

  RETURN QUERY
  SELECT
    v_donor.id,
    v_donor.profile_id,
    v_donor.blood_group,
    v_donor.last_donation_at,
    v_donor.donation_count,
    public.is_blood_donor_currently_eligible(v_donor, v_dhi),
    v_donor.is_available,
    v_donor.share_name_with_hospitals,
    v_donor.share_phone_with_hospitals,
    v_donor.last_donation_recorded_by_self,
    (v_def.id IS NOT NULL),
    v_def.deferral_type,
    v_def.eligible_after,
    v_def.reason;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_my_blood_donor_eligibility()
RETURNS public.blood_donors
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_donor public.blood_donors%ROWTYPE;
  v_dhi text;
  v_eligible boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT * INTO v_donor FROM public.blood_donors WHERE profile_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'blood donor profile not found'; END IF;

  SELECT digital_health_id INTO v_dhi FROM public.profiles WHERE id = auth.uid();
  v_eligible := public.is_blood_donor_currently_eligible(v_donor, v_dhi);

  IF v_eligible IS DISTINCT FROM v_donor.is_eligible THEN
    UPDATE public.blood_donors
    SET is_eligible = v_eligible
    WHERE id = v_donor.id
    RETURNING * INTO v_donor;
  END IF;

  RETURN v_donor;
END;
$$;

-- Keep is_available intact when confirming a donation so the donor automatically becomes
-- visible to hospitals again once the 4-month recovery window finishes (unless they pause it).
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
  SET last_donation_at = current_date,
      donation_count = donation_count + 1,
      is_eligible = false,
      last_donation_recorded_by_self = false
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

CREATE OR REPLACE FUNCTION public.confirm_broadcast_donor_donation(
  p_response_id uuid,
  p_bank_id uuid,
  p_units int DEFAULT 1
)
RETURNS public.blood_donations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  response_row public.blood_broadcast_responses;
  request_row public.blood_requests;
  donor public.blood_donors;
  donor_dhi text;
  bank public.blood_banks;
  hospital_row public.hospitals;
  result public.blood_donations;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT * INTO bank
  FROM public.blood_banks b
  WHERE b.id = p_bank_id
    AND (b.owner_id = auth.uid() OR public.is_admin())
    AND b.verification = 'verified'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'verified blood bank required';
  END IF;

  SELECT * INTO response_row
  FROM public.blood_broadcast_responses
  WHERE id = p_response_id
    AND status = 'confirmed'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'confirmed donor response not found';
  END IF;

  SELECT * INTO request_row
  FROM public.blood_requests
  WHERE id = response_row.request_id
  FOR UPDATE;

  IF NOT FOUND OR request_row.status NOT IN ('open','partially_fulfilled') THEN
    RAISE EXCEPTION 'blood request is no longer open';
  END IF;

  SELECT * INTO hospital_row
  FROM public.hospitals
  WHERE id = request_row.hospital_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'hospital not found';
  END IF;

  IF NOT (
    bank.hospital_id = hospital_row.id
    OR (
      bank.city IS NOT NULL AND hospital_row.city IS NOT NULL
      AND lower(trim(bank.city)) = lower(trim(hospital_row.city))
    )
  ) THEN
    RAISE EXCEPTION 'blood bank is outside the request coordination area';
  END IF;

  IF p_units < 1 OR p_units > response_row.units THEN
    RAISE EXCEPTION 'invalid donation units';
  END IF;

  IF p_units > (request_row.units - request_row.units_fulfilled) THEN
    RAISE EXCEPTION 'donation exceeds remaining requested units';
  END IF;

  SELECT * INTO donor
  FROM public.blood_donors
  WHERE id = response_row.donor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'donor not found';
  END IF;

  SELECT digital_health_id INTO donor_dhi FROM public.profiles WHERE id = donor.profile_id;
  IF NOT public.is_blood_donor_currently_eligible(donor, donor_dhi) THEN
    RAISE EXCEPTION 'donor is no longer clinically eligible';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.blood_donations
    WHERE broadcast_response_id = response_row.id
  ) THEN
    RAISE EXCEPTION 'donor response has already been fulfilled';
  END IF;

  INSERT INTO public.blood_donations(
    donor_id, bank_id, broadcast_response_id, donated_at, units
  )
  VALUES(
    donor.id, bank.id, response_row.id, current_date, p_units
  )
  RETURNING * INTO result;

  UPDATE public.blood_broadcast_responses
  SET status = 'fulfilled',
      fulfilled_at = now(),
      updated_at = now()
  WHERE id = response_row.id;

  UPDATE public.blood_donors
  SET last_donation_at = current_date,
      donation_count = donation_count + 1,
      is_eligible = false,
      last_donation_recorded_by_self = false
  WHERE id = donor.id;

  UPDATE public.blood_requests
  SET units_fulfilled = units_fulfilled + p_units,
      status = CASE
        WHEN units_fulfilled + p_units >= units
        THEN 'fulfilled'::request_status
        ELSE 'partially_fulfilled'::request_status
      END
  WHERE id = request_row.id
  RETURNING * INTO request_row;

  IF request_row.status = 'fulfilled' THEN
    PERFORM public.release_excess_blood_broadcast_commitments(request_row.id);
  END IF;

  INSERT INTO public.notifications(user_id,type,title,body,data,priority)
  SELECT d.profile_id,
         'blood_broadcast.donation_recorded',
         'Blood donation recorded',
         'Your donation has been recorded against the hospital blood request.',
         jsonb_build_object(
           'blood_request_id', request_row.id,
           'response_id', response_row.id,
           'donation_id', result.id,
           'units', p_units
         ),
         'high'
  FROM public.blood_donors d
  WHERE d.id = donor.id;

  INSERT INTO public.notifications(user_id,type,title,body,data,priority)
  VALUES(
    request_row.requester_id,
    'blood_request.donor_fulfilled',
    'Donor blood received',
    p_units || ' unit(s) of ' || request_row.blood_group || ' blood were recorded from the donor network.',
    jsonb_build_object(
      'blood_request_id', request_row.id,
      'donation_id', result.id,
      'units', p_units
    ),
    'high'
  );

  INSERT INTO public.audit_logs(actor_id,action,table_name,record_id,new_data)
  VALUES(
    auth.uid(),
    'blood_request.donor_fulfilled',
    'blood_donations',
    result.id::text,
    jsonb_build_object(
      'request_id', request_row.id,
      'response_id', response_row.id,
      'bank_id', bank.id,
      'units', p_units
    )
  );

  RETURN result;
END;
$$;

-- Update offer_blood_donation, offer_blood_broadcast_response, confirm_blood_broadcast_response
-- to use dynamic 4-month eligibility rather than stale is_eligible boolean.
CREATE OR REPLACE FUNCTION public.offer_blood_donation(
  p_request_id uuid,
  p_units int DEFAULT 1
)
RETURNS public.blood_donor_offers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d public.blood_donors;
  dhi text;
  r public.blood_requests;
  result public.blood_donor_offers;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_units < 1 THEN RAISE EXCEPTION 'units must be positive'; END IF;

  SELECT * INTO d
  FROM public.blood_donors
  WHERE profile_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND OR NOT d.is_available THEN
    RAISE EXCEPTION 'donor is not currently eligible and available';
  END IF;

  SELECT digital_health_id INTO dhi FROM public.profiles WHERE id = auth.uid();
  IF NOT public.is_blood_donor_currently_eligible(d, dhi) THEN
    RAISE EXCEPTION 'donor is not currently eligible and available';
  END IF;

  SELECT * INTO r
  FROM public.blood_requests
  WHERE id = p_request_id
    AND status IN ('open','partially_fulfilled')
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'blood request is no longer open'; END IF;

  IF public.blood_compatible(d.blood_group, r.blood_group) IS NOT TRUE THEN
    RAISE EXCEPTION 'donor blood group is not compatible with this request';
  END IF;

  IF p_units > (r.units - r.units_fulfilled) THEN
    RAISE EXCEPTION 'offer exceeds remaining requested units';
  END IF;

  INSERT INTO public.blood_donor_offers(request_id, donor_id, units)
  VALUES (p_request_id, d.id, p_units)
  ON CONFLICT DO NOTHING
  RETURNING * INTO result;

  IF NOT FOUND THEN
    SELECT * INTO result
    FROM public.blood_donor_offers
    WHERE request_id = p_request_id
      AND donor_id = d.id
      AND status IN ('offered','accepted')
    LIMIT 1;
  END IF;

  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.offer_blood_broadcast_response(p_request_id uuid)
RETURNS public.blood_broadcast_responses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  donor public.blood_donors;
  profile_row public.profiles;
  r public.blood_requests;
  response_row public.blood_broadcast_responses;
  active_count int;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT d.* INTO donor
  FROM public.blood_donors d
  WHERE d.profile_id = auth.uid()
  FOR UPDATE;

  IF donor.id IS NULL THEN
    RAISE EXCEPTION 'donor is not currently eligible and available';
  END IF;

  SELECT p.* INTO profile_row
  FROM public.profiles p
  WHERE p.id = auth.uid();

  IF profile_row.id IS NULL OR NOT donor.is_available OR NOT public.is_blood_donor_currently_eligible(donor, profile_row.digital_health_id) THEN
    RAISE EXCEPTION 'donor is not currently eligible and available';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.blood_broadcast_responses br
    WHERE br.donor_id = donor.id AND br.status IN ('queued','confirmed')
  ) OR EXISTS (
    SELECT 1 FROM public.blood_donor_offers bo
    WHERE bo.donor_id = donor.id AND bo.status IN ('offered','accepted')
  ) THEN
    RAISE EXCEPTION 'donor is already committed to another blood response';
  END IF;

  SELECT r.* INTO r
  FROM public.blood_requests r
  JOIN public.hospitals h ON h.id = r.hospital_id
  WHERE r.id = p_request_id
    AND r.hospital_id IS NOT NULL
    AND h.verification = 'verified'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'blood broadcast not found';
  END IF;

  IF r.status NOT IN ('open','partially_fulfilled') THEN
    RAISE EXCEPTION 'blood request is no longer open';
  END IF;

  IF r.broadcast_closed_at IS NOT NULL OR r.broadcast_expires_at <= now() THEN
    RAISE EXCEPTION 'blood broadcast is no longer active';
  END IF;

  IF profile_row.city IS NULL THEN
    RAISE EXCEPTION 'donor city is required for city-scoped response';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.hospitals h
    WHERE h.id = r.hospital_id
      AND h.city IS NOT NULL
      AND lower(trim(h.city)) = lower(trim(profile_row.city))
  ) THEN
    RAISE EXCEPTION 'blood broadcast is outside the donor city';
  END IF;

  IF NOT public.blood_compatible(donor.blood_group, r.blood_group) THEN
    RAISE EXCEPTION 'donor blood group is not compatible with this request';
  END IF;

  IF r.donor_target_count IS NOT NULL THEN
    SELECT count(*) INTO active_count
    FROM public.blood_broadcast_responses br
    WHERE br.request_id = r.id
      AND br.status IN ('queued','confirmed');

    IF active_count >= r.donor_target_count THEN
      UPDATE public.blood_requests
      SET broadcast_closed_at = COALESCE(broadcast_closed_at, now())
      WHERE id = r.id;
      RAISE EXCEPTION 'donor target has already been reached';
    END IF;
  END IF;

  INSERT INTO public.blood_broadcast_responses(request_id, donor_id, status)
  VALUES (r.id, donor.id, 'queued')
  RETURNING * INTO response_row;

  SELECT count(*) INTO active_count
  FROM public.blood_broadcast_responses br
  WHERE br.request_id = r.id
    AND br.status IN ('queued','confirmed');

  IF r.donor_target_count IS NOT NULL
     AND active_count >= r.donor_target_count THEN
    UPDATE public.blood_requests
    SET broadcast_closed_at = now()
    WHERE id = r.id;

    INSERT INTO public.notifications(user_id, type, title, body, data, priority)
    SELECT h.owner_id,
           'blood_broadcast.target_reached',
           'Blood donor target reached',
           'Your ' || r.blood_group || ' blood broadcast has reached ' || active_count || ' donor responses.',
           jsonb_build_object(
             'blood_request_id', r.id,
             'response_count', active_count,
             'target_count', r.donor_target_count
           ),
           CASE WHEN r.broadcast_mode = 'emergency' THEN 'critical'::notification_priority ELSE 'high'::notification_priority END
    FROM public.hospitals h
    WHERE h.id = r.hospital_id;
  END IF;

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  SELECT h.owner_id,
         'blood_broadcast.response',
         CASE WHEN r.broadcast_mode = 'emergency' THEN 'Emergency donor response' ELSE 'New blood donor response' END,
         'A donor has joined your ' || r.blood_group || ' blood response queue.',
         jsonb_build_object(
           'blood_request_id', r.id,
           'response_id', response_row.id,
           'blood_group', r.blood_group,
           'broadcast_mode', r.broadcast_mode
         ),
         CASE WHEN r.broadcast_mode = 'emergency' THEN 'critical'::notification_priority ELSE 'high'::notification_priority END
  FROM public.hospitals h
  WHERE h.id = r.hospital_id;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    'blood_broadcast.response_queued',
    'blood_broadcast_responses',
    response_row.id::text,
    jsonb_build_object(
      'request_id', r.id,
      'donor_id', donor.id,
      'broadcast_mode', r.broadcast_mode
    )
  );

  RETURN response_row;
END;
$$;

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
  donor_dhi text;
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
  IF NOT FOUND OR NOT donor.is_available THEN
    RAISE EXCEPTION 'donor is no longer eligible and available';
  END IF;

  SELECT digital_health_id INTO donor_dhi FROM public.profiles WHERE id = donor.profile_id;
  IF NOT public.is_blood_donor_currently_eligible(donor, donor_dhi) THEN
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

-- Drop and recreate broadcast RPCs with emergency_reason + dynamic 4-month eligibility.
DROP FUNCTION IF EXISTS public.create_hospital_blood_broadcast(uuid,text,blood_group,int,text,urgency_level,timestamptz,int,int,text);
CREATE OR REPLACE FUNCTION public.create_hospital_blood_broadcast(
  p_hospital_id uuid,
  p_patient_name text,
  p_blood_group blood_group,
  p_units int,
  p_broadcast_mode text DEFAULT 'normal',
  p_urgency urgency_level DEFAULT 'standard',
  p_needed_by timestamptz DEFAULT NULL,
  p_duration_minutes int DEFAULT 1440,
  p_donor_target_count int DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_emergency_reason text DEFAULT NULL
)
RETURNS public.blood_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  h public.hospitals;
  r public.blood_requests;
  expiry_at timestamptz;
  clean_reason text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  IF p_units < 1 OR p_units > 1000 THEN
    RAISE EXCEPTION 'units must be between 1 and 1000';
  END IF;

  IF nullif(trim(coalesce(p_patient_name,'')), '') IS NULL THEN
    RAISE EXCEPTION 'patient name is required';
  END IF;

  IF p_broadcast_mode NOT IN ('normal','emergency') THEN
    RAISE EXCEPTION 'invalid broadcast mode';
  END IF;

  IF p_broadcast_mode = 'emergency' AND p_urgency <> 'critical' THEN
    RAISE EXCEPTION 'emergency broadcasts must use critical urgency';
  END IF;

  IF p_broadcast_mode = 'emergency' AND p_needed_by IS NULL THEN
    RAISE EXCEPTION 'emergency broadcasts require a needed-by time';
  END IF;

  IF p_duration_minutes NOT BETWEEN 15 AND 10080 THEN
    RAISE EXCEPTION 'broadcast duration must be between 15 minutes and 7 days';
  END IF;

  IF p_broadcast_mode = 'emergency' AND p_duration_minutes > 1440 THEN
    RAISE EXCEPTION 'emergency broadcast duration cannot exceed 24 hours';
  END IF;

  IF p_needed_by IS NOT NULL AND p_needed_by <= now() THEN
    RAISE EXCEPTION 'needed-by time must be in the future';
  END IF;

  IF p_donor_target_count IS NOT NULL
     AND (p_donor_target_count < 1 OR p_donor_target_count > 1000) THEN
    RAISE EXCEPTION 'donor target must be between 1 and 1000';
  END IF;

  clean_reason := nullif(left(trim(coalesce(p_emergency_reason, '')), 160), '');

  SELECT * INTO h
  FROM public.hospitals
  WHERE id = p_hospital_id
    AND owner_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'hospital not found or unauthorized';
  END IF;

  IF public.is_admin() THEN
    SELECT * INTO h FROM public.hospitals WHERE id = p_hospital_id FOR UPDATE;
  END IF;

  IF NOT FOUND OR h.verification <> 'verified' THEN
    RAISE EXCEPTION 'verified hospital is required for donor broadcast';
  END IF;

  IF nullif(trim(coalesce(h.city,'')), '') IS NULL
     OR nullif(trim(coalesce(h.address,'')), '') IS NULL THEN
    RAISE EXCEPTION 'hospital city and address are required for donor broadcast';
  END IF;

  IF p_broadcast_mode = 'emergency'
     AND (h.lat IS NULL OR h.lng IS NULL) THEN
    RAISE EXCEPTION 'hospital coordinates are required for emergency donor broadcast';
  END IF;

  expiry_at := now() + make_interval(mins => p_duration_minutes);
  IF p_needed_by IS NOT NULL AND p_needed_by < expiry_at THEN
    expiry_at := p_needed_by;
  END IF;

  INSERT INTO public.blood_requests (
    requester_id, hospital_id, patient_name, blood_group, units,
    urgency, status, needed_by, notes, emergency_reason,
    broadcast_mode, broadcast_expires_at, donor_target_count
  )
  VALUES (
    auth.uid(), h.id, trim(p_patient_name), p_blood_group, p_units,
    p_urgency, 'open', p_needed_by,
    nullif(trim(coalesce(p_notes,'')), ''),
    clean_reason,
    p_broadcast_mode, expiry_at, p_donor_target_count
  )
  RETURNING * INTO r;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    'blood_broadcast.created',
    'blood_requests',
    r.id::text,
    jsonb_build_object(
      'hospital_id', h.id,
      'blood_group', p_blood_group,
      'units', p_units,
      'urgency', p_urgency,
      'broadcast_mode', p_broadcast_mode,
      'emergency_reason', clean_reason,
      'broadcast_expires_at', expiry_at,
      'donor_target_count', p_donor_target_count
    )
  );

  RETURN r;
END;
$$;

DROP FUNCTION IF EXISTS public.get_blood_broadcasts_for_donor();
CREATE OR REPLACE FUNCTION public.get_blood_broadcasts_for_donor()
RETURNS TABLE (
  request_id uuid,
  hospital_id uuid,
  hospital_name text,
  hospital_city text,
  hospital_address text,
  hospital_lat double precision,
  hospital_lng double precision,
  blood_group blood_group,
  units int,
  urgency urgency_level,
  broadcast_mode text,
  emergency_reason text,
  needed_by timestamptz,
  broadcast_expires_at timestamptz,
  donor_target_count int,
  response_count bigint,
  distance_km numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  donor public.blood_donors;
  donor_profile public.profiles;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT d.* INTO donor
  FROM public.blood_donors d
  WHERE d.profile_id = auth.uid();

  IF donor.id IS NULL THEN
    RETURN;
  END IF;

  SELECT p.* INTO donor_profile
  FROM public.profiles p
  WHERE p.id = auth.uid();

  IF donor_profile.id IS NULL OR NOT donor.is_available OR NOT public.is_blood_donor_currently_eligible(donor, donor_profile.digital_health_id) THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.blood_broadcast_responses br
    WHERE br.donor_id = donor.id
      AND br.status IN ('queued','confirmed')
  ) OR EXISTS (
    SELECT 1
    FROM public.blood_donor_offers bo
    WHERE bo.donor_id = donor.id
      AND bo.status IN ('offered','accepted')
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    h.id,
    h.name,
    h.city,
    h.address,
    h.lat,
    h.lng,
    r.blood_group,
    GREATEST(r.units - r.units_fulfilled, 0),
    r.urgency,
    r.broadcast_mode,
    r.emergency_reason,
    r.needed_by,
    r.broadcast_expires_at,
    r.donor_target_count,
    (
      SELECT count(*)
      FROM public.blood_broadcast_responses br
      WHERE br.request_id = r.id
        AND br.status IN ('queued','confirmed')
    ),
    CASE
      WHEN donor_profile.lat IS NOT NULL
       AND donor_profile.lng IS NOT NULL
       AND h.lat IS NOT NULL
       AND h.lng IS NOT NULL
      THEN round((
        earth_distance(
          ll_to_earth(donor_profile.lat, donor_profile.lng),
          ll_to_earth(h.lat, h.lng)
        ) / 1000.0
      )::numeric, 1)
      ELSE NULL
    END
  FROM public.blood_requests r
  JOIN public.hospitals h ON h.id = r.hospital_id
  WHERE r.hospital_id IS NOT NULL
    AND h.verification = 'verified'
    AND r.status IN ('open','partially_fulfilled')
    AND r.units_fulfilled < r.units
    AND r.broadcast_closed_at IS NULL
    AND r.broadcast_expires_at > now()
    AND (
      donor_profile.city IS NOT NULL
      AND h.city IS NOT NULL
      AND lower(trim(donor_profile.city)) = lower(trim(h.city))
    )
    AND public.blood_compatible(donor.blood_group, r.blood_group)
  ORDER BY
    CASE r.broadcast_mode WHEN 'emergency' THEN 0 ELSE 1 END,
    CASE r.urgency WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'standard' THEN 2 ELSE 3 END,
    r.broadcast_expires_at ASC,
    distance_km NULLS LAST,
    r.created_at ASC
  LIMIT 50;
END;
$$;

DROP FUNCTION IF EXISTS public.get_my_blood_broadcast_responses();
CREATE OR REPLACE FUNCTION public.get_my_blood_broadcast_responses()
RETURNS TABLE (
  response_id uuid,
  request_id uuid,
  status public.blood_broadcast_response_status,
  responded_at timestamptz,
  confirmed_at timestamptz,
  hospital_name text,
  hospital_city text,
  hospital_address text,
  blood_group blood_group,
  units int,
  urgency urgency_level,
  broadcast_mode text,
  emergency_reason text,
  needed_by timestamptz,
  broadcast_expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE donor_id_value uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT id INTO donor_id_value
  FROM public.blood_donors
  WHERE profile_id = auth.uid();

  IF donor_id_value IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    br.id,
    r.id,
    br.status,
    br.responded_at,
    br.confirmed_at,
    h.name,
    h.city,
    h.address,
    r.blood_group,
    GREATEST(r.units - r.units_fulfilled, 0),
    r.urgency,
    r.broadcast_mode,
    r.emergency_reason,
    r.needed_by,
    r.broadcast_expires_at
  FROM public.blood_broadcast_responses br
  JOIN public.blood_requests r ON r.id = br.request_id
  JOIN public.hospitals h ON h.id = r.hospital_id
  WHERE br.donor_id = donor_id_value
    AND br.status IN ('queued','confirmed')
  ORDER BY
    CASE br.status WHEN 'confirmed' THEN 0 ELSE 1 END,
    CASE r.broadcast_mode WHEN 'emergency' THEN 0 ELSE 1 END,
    br.responded_at DESC
  LIMIT 20;
END;
$$;

DROP FUNCTION IF EXISTS public.get_hospital_blood_broadcasts(uuid);
CREATE OR REPLACE FUNCTION public.get_hospital_blood_broadcasts(p_hospital_id uuid)
RETURNS TABLE (
  request_id uuid,
  patient_name text,
  blood_group blood_group,
  units int,
  units_fulfilled int,
  urgency urgency_level,
  broadcast_mode text,
  emergency_reason text,
  status request_status,
  needed_by timestamptz,
  broadcast_expires_at timestamptz,
  donor_target_count int,
  response_count bigint,
  broadcast_closed_at timestamptz,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  IF NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM public.hospitals h
       WHERE h.id = p_hospital_id AND h.owner_id = auth.uid()
     )
  THEN
    RAISE EXCEPTION 'hospital access required';
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.patient_name,
    r.blood_group,
    r.units,
    r.units_fulfilled,
    r.urgency,
    r.broadcast_mode,
    r.emergency_reason,
    r.status,
    r.needed_by,
    r.broadcast_expires_at,
    r.donor_target_count,
    (
      SELECT count(*)
      FROM public.blood_broadcast_responses br
      WHERE br.request_id = r.id
        AND br.status IN ('queued','confirmed')
    ),
    r.broadcast_closed_at,
    r.created_at
  FROM public.blood_requests r
  WHERE r.hospital_id = p_hospital_id
  ORDER BY
    CASE WHEN r.broadcast_closed_at IS NULL AND r.broadcast_expires_at > now() THEN 0 ELSE 1 END,
    CASE r.broadcast_mode WHEN 'emergency' THEN 0 ELSE 1 END,
    CASE r.urgency WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'standard' THEN 2 ELSE 3 END,
    r.created_at DESC
  LIMIT 100;
END;
$$;

-- Hospital eligible donor directory: returns ONLY currently eligible, available, uncommitted
-- citizens in the hospital's city, honoring citizen opt-in flags for name & phone number.
CREATE OR REPLACE FUNCTION public.get_hospital_eligible_donors(p_hospital_id uuid)
RETURNS TABLE (
  donor_id uuid,
  blood_group blood_group,
  donor_city text,
  distance_km numeric,
  share_name boolean,
  share_phone boolean,
  donor_name text,
  donor_phone text,
  last_donation_at date,
  donation_count int
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  h public.hospitals%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  SELECT * INTO h
  FROM public.hospitals
  WHERE id = p_hospital_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'hospital not found';
  END IF;

  IF NOT public.is_admin() AND h.owner_id <> auth.uid() THEN
    RAISE EXCEPTION 'hospital access required';
  END IF;

  IF h.verification <> 'verified' AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'verified hospital is required';
  END IF;

  RETURN QUERY
  SELECT
    d.id,
    d.blood_group,
    p.city,
    CASE
      WHEN p.lat IS NOT NULL AND p.lng IS NOT NULL AND h.lat IS NOT NULL AND h.lng IS NOT NULL
      THEN round((
        earth_distance(ll_to_earth(p.lat, p.lng), ll_to_earth(h.lat, h.lng)) / 1000.0
      )::numeric, 1)
      ELSE NULL
    END AS distance_km,
    d.share_name_with_hospitals,
    d.share_phone_with_hospitals,
    CASE WHEN d.share_name_with_hospitals THEN p.full_name ELSE NULL END,
    CASE WHEN d.share_phone_with_hospitals THEN p.phone ELSE NULL END,
    d.last_donation_at,
    d.donation_count
  FROM public.blood_donors d
  JOIN public.profiles p ON p.id = d.profile_id
  WHERE p.role IN ('citizen', 'volunteer')
    AND d.is_available = true
    AND public.is_blood_donor_currently_eligible(d, p.digital_health_id) = true
    AND h.city IS NOT NULL
    AND p.city IS NOT NULL
    AND lower(trim(p.city)) = lower(trim(h.city))
    AND NOT EXISTS (
      SELECT 1 FROM public.blood_broadcast_responses br
      WHERE br.donor_id = d.id AND br.status IN ('queued', 'confirmed')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.blood_donor_offers bo
      WHERE bo.donor_id = d.id AND bo.status IN ('offered', 'accepted')
    )
  ORDER BY distance_km NULLS LAST, d.last_donation_at ASC NULLS FIRST, d.donation_count DESC
  LIMIT 100;
END;
$$;

-- Update trg_notify_blood_request() to match on dynamic 4-month eligibility and include emergency_reason.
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
    INSERT INTO public.notifications(user_id, type, title, body, priority, data)
    SELECT
      eligible.profile_id,
      CASE WHEN NEW.broadcast_mode = 'emergency' THEN 'blood_broadcast.emergency' ELSE 'blood_broadcast.normal' END,
      CASE WHEN NEW.broadcast_mode = 'emergency' THEN 'Emergency blood required' ELSE 'Blood donation needed nearby' END,
      eligible.hospital_name || ' needs ' || NEW.blood_group || ' blood.'
      || CASE WHEN NEW.emergency_reason IS NOT NULL
              THEN ' Reason: ' || NEW.emergency_reason || '.'
              ELSE ''
         END
      || CASE WHEN NEW.needed_by IS NOT NULL
              THEN ' Needed by ' || to_char(NEW.needed_by AT TIME ZONE 'Asia/Dhaka', 'DD Mon HH24:MI') || '.'
              ELSE ''
         END,
      CASE WHEN NEW.broadcast_mode = 'emergency' THEN 'critical'::notification_priority
           WHEN NEW.urgency IN ('high', 'critical') THEN 'high'::notification_priority
           ELSE 'normal'::notification_priority END,
      jsonb_build_object(
        'blood_request_id', NEW.id,
        'blood_group', NEW.blood_group,
        'broadcast_mode', NEW.broadcast_mode,
        'emergency_reason', NEW.emergency_reason,
        'urgency', NEW.urgency,
        'needed_by', NEW.needed_by,
        'broadcast_expires_at', NEW.broadcast_expires_at,
        'donor_target_count', NEW.donor_target_count,
        'route', '/app/blood-network'
      )
    FROM (
      SELECT d.profile_id, h.name AS hospital_name
      FROM public.blood_donors d
      JOIN public.profiles p ON p.id = d.profile_id
      JOIN public.hospitals h ON h.id = NEW.hospital_id
      WHERE d.is_available = true
        AND public.is_blood_donor_currently_eligible(d, p.digital_health_id) = true
        AND p.role IN ('citizen', 'volunteer')
        AND h.city IS NOT NULL
        AND p.city IS NOT NULL
        AND lower(trim(p.city)) = lower(trim(h.city))
        AND public.blood_compatible(d.blood_group, NEW.blood_group)
        AND NOT EXISTS (
          SELECT 1 FROM public.blood_broadcast_responses br
          WHERE br.donor_id = d.id AND br.status IN ('queued', 'confirmed')
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.blood_donor_offers bo
          WHERE bo.donor_id = d.id AND bo.status IN ('offered', 'accepted')
        )
      ORDER BY d.last_donation_at ASC NULLS FIRST, d.donation_count DESC
      LIMIT GREATEST(50, LEAST(COALESCE(NEW.donor_target_count * 10, 200), 200))
    ) AS eligible;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.is_blood_donor_currently_eligible(public.blood_donors, text) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION public.save_my_blood_donor_profile(blood_group, boolean, date, boolean, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_my_blood_donor_profile(blood_group, boolean, date, boolean, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.get_my_blood_donor_status() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_my_blood_donor_status() TO authenticated;

REVOKE ALL ON FUNCTION public.refresh_my_blood_donor_eligibility() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.refresh_my_blood_donor_eligibility() TO authenticated;

REVOKE ALL ON FUNCTION public.create_hospital_blood_broadcast(uuid,text,blood_group,int,text,urgency_level,timestamptz,int,int,text,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.create_hospital_blood_broadcast(uuid,text,blood_group,int,text,urgency_level,timestamptz,int,int,text,text) TO authenticated;

REVOKE ALL ON FUNCTION public.get_blood_broadcasts_for_donor() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_blood_broadcasts_for_donor() TO authenticated;

REVOKE ALL ON FUNCTION public.get_my_blood_broadcast_responses() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_my_blood_broadcast_responses() TO authenticated;

REVOKE ALL ON FUNCTION public.get_hospital_blood_broadcasts(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_hospital_blood_broadcasts(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.get_hospital_eligible_donors(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_hospital_eligible_donors(uuid) TO authenticated;
