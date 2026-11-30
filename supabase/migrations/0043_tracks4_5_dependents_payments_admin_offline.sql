-- ============================================================================
-- Migration 0043: Tracks 4-5 — Family Dependents, Citizen Diagnostics,
--   Payment & Insurance Claims, Notification Preferences, GDPR Export/Erasure,
--   Blood Component Bags, Organ Cold Ischemia/Custody & Admin Governance
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Family / Dependent Care Profiles (Strict guardian_id = auth.uid())
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.patient_dependents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guardian_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  relation text NOT NULL CHECK (relation IN ('child', 'parent', 'spouse', 'ward', 'other')),
  dob date,
  gender public.gender_type,
  blood_group public.blood_group,
  allergies text[] NOT NULL DEFAULT '{}'::text[],
  chronic_conditions text[] NOT NULL DEFAULT '{}'::text[],
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS patient_dependents_guardian_idx
  ON public.patient_dependents(guardian_id, created_at DESC);

ALTER TABLE public.patient_dependents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS patient_dependents_owner ON public.patient_dependents;
CREATE POLICY patient_dependents_owner ON public.patient_dependents
  FOR ALL USING (guardian_id = auth.uid() OR public.is_admin())
  WITH CHECK (guardian_id = auth.uid() OR public.is_admin());

-- ---------------------------------------------------------------------------
-- 2. Citizen Self-Service Lab Catalog, Home Phlebotomy & Order Tracking
-- ---------------------------------------------------------------------------
ALTER TABLE public.lab_tests
  ADD COLUMN IF NOT EXISTS prep_instructions text;

ALTER TABLE public.lab_orders
  ADD COLUMN IF NOT EXISTS collection_type text NOT NULL DEFAULT 'walk_in' CHECK (collection_type IN ('walk_in', 'home_collection')),
  ADD COLUMN IF NOT EXISTS collection_address text,
  ADD COLUMN IF NOT EXISTS collection_window text;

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
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF COALESCE(array_length(p_test_ids, 1), 0) = 0 THEN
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

  FOREACH v_tid IN ARRAY p_test_ids LOOP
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

CREATE OR REPLACE FUNCTION public.get_my_lab_orders()
RETURNS TABLE (
  order_id uuid,
  lab_id uuid,
  lab_name text,
  lab_city text,
  priority urgency_level,
  order_status report_status,
  collection_type text,
  collection_address text,
  collection_window text,
  booked_at timestamptz,
  items jsonb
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
    o.id,
    l.id,
    l.name,
    l.city,
    o.priority,
    o.status,
    o.collection_type,
    o.collection_address,
    o.collection_window,
    o.booked_at,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'item_id', i.id,
        'test_id', t.id,
        'test_name', t.name,
        'price', t.price,
        'prep_instructions', t.prep_instructions,
        'sample_status', i.sample_status,
        'specimen_barcode', i.specimen_barcode,
        'sample_rejection_reason', i.sample_rejection_reason
      ))
      FROM public.lab_order_items i
      JOIN public.lab_tests t ON t.id = i.test_id
      WHERE i.order_id = o.id
    ), '[]'::jsonb) AS items
  FROM public.lab_orders o
  JOIN public.laboratories l ON l.id = o.lab_id
  WHERE o.patient_id = auth.uid()
  ORDER BY o.booked_at DESC
  LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.create_citizen_lab_order(uuid, uuid[], text, text, text, urgency_level),
  public.get_my_lab_orders() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.create_citizen_lab_order(uuid, uuid[], text, text, text, urgency_level),
  public.get_my_lab_orders() TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Payment Checkout Ledger & Insurance Claims
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reference_type text NOT NULL CHECK (reference_type IN ('appointment', 'lab_order', 'pharmacy_share', 'admission')),
  reference_id uuid NOT NULL,
  amount_bdt numeric(10,2) NOT NULL CHECK (amount_bdt >= 0),
  payment_method text NOT NULL CHECK (payment_method IN ('clinic_cash', 'card_sandbox', 'mobile_wallet_sandbox', 'insurance_covered')),
  status text NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'refunded')),
  invoice_number text NOT NULL UNIQUE,
  paid_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.insurance_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  policy_provider text NOT NULL,
  policy_no text NOT NULL,
  reference_type text NOT NULL CHECK (reference_type IN ('appointment', 'lab_order', 'pharmacy_share', 'admission')),
  reference_id uuid NOT NULL,
  claimed_amount_bdt numeric(10,2) NOT NULL CHECK (claimed_amount_bdt >= 0),
  approved_amount_bdt numeric(10,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'in_review', 'approved', 'declined')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.insurance_claims ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payment_tx_owner ON public.payment_transactions;
CREATE POLICY payment_tx_owner ON public.payment_transactions FOR SELECT USING (patient_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS insurance_claims_owner ON public.insurance_claims;
CREATE POLICY insurance_claims_owner ON public.insurance_claims FOR SELECT USING (patient_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.record_care_payment(
  p_reference_type text,
  p_reference_id uuid,
  p_payment_method text
) RETURNS public.payment_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_amount numeric(10,2) := NULL;
  v_inv text;
  v_row public.payment_transactions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_payment_method NOT IN ('clinic_cash', 'card_sandbox', 'mobile_wallet_sandbox', 'insurance_covered') THEN
    RAISE EXCEPTION 'unsupported payment method';
  END IF;

  IF p_reference_type = 'appointment' THEN
    SELECT COALESCE(a.amount_charged, d.consultation_fee, 0) INTO v_amount
    FROM public.appointments a JOIN public.doctors d ON d.id = a.doctor_id
    WHERE a.id = p_reference_id AND a.patient_id = auth.uid();
  ELSIF p_reference_type = 'lab_order' THEN
    SELECT COALESCE(SUM(t.price), 0) INTO v_amount
    FROM public.lab_orders o JOIN public.lab_order_items i ON i.order_id = o.id JOIN public.lab_tests t ON t.id = i.test_id
    WHERE o.id = p_reference_id AND o.patient_id = auth.uid();
  ELSIF p_reference_type = 'pharmacy_share' THEN
    SELECT s.dispensed_total INTO v_amount
    FROM public.prescription_pharmacy_shares s
    WHERE s.id = p_reference_id AND s.patient_id = auth.uid() AND s.status = 'fulfilled';
  ELSIF p_reference_type = 'admission' THEN
    SELECT a.stay_fee_bdt INTO v_amount
    FROM public.admissions a WHERE a.id = p_reference_id AND a.patient_id = auth.uid();
  END IF;

  IF v_amount IS NULL THEN RAISE EXCEPTION 'billable item not found for user'; END IF;

  v_inv := 'INV-' || TO_CHAR(now(), 'YYYYMMDD') || '-' || UPPER(LEFT(replace(gen_random_uuid()::text, '-', ''), 6));

  INSERT INTO public.payment_transactions (
    patient_id, reference_type, reference_id, amount_bdt, payment_method, status, invoice_number
  ) VALUES (
    auth.uid(), p_reference_type, p_reference_id, round(v_amount, 2), p_payment_method, 'paid', v_inv
  ) RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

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
  ELSIF p_reference_type = 'lab_order' THEN
    SELECT COALESCE(SUM(t.price), 0) INTO v_amount
    FROM public.lab_orders o JOIN public.lab_order_items i ON i.order_id = o.id JOIN public.lab_tests t ON t.id = i.test_id
    WHERE o.id = p_reference_id AND o.patient_id = auth.uid();
  ELSIF p_reference_type = 'pharmacy_share' THEN
    SELECT COALESCE(s.dispensed_total, 0) INTO v_amount
    FROM public.prescription_pharmacy_shares s WHERE s.id = p_reference_id AND s.patient_id = auth.uid();
  ELSIF p_reference_type = 'admission' THEN
    SELECT COALESCE(a.stay_fee_bdt, 0) INTO v_amount
    FROM public.admissions a WHERE a.id = p_reference_id AND a.patient_id = auth.uid();
  END IF;

  INSERT INTO public.insurance_claims (
    patient_id, policy_provider, policy_no, reference_type, reference_id, claimed_amount_bdt, notes
  ) VALUES (
    auth.uid(), v_pp.insurance->>'provider', v_pp.insurance->>'policy_no', p_reference_type, p_reference_id, round(COALESCE(v_amount, 0), 2), NULLIF(trim(COALESCE(p_notes, '')), '')
  ) RETURNING * INTO v_claim;

  RETURN v_claim;
END;
$$;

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
  v_pharmacy jsonb;
  v_admissions jsonb;
  v_payments jsonb;
  v_claims jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(q) ORDER BY q.scheduled_at DESC), '[]'::jsonb)
  INTO v_appts
  FROM (
    SELECT a.id, a.scheduled_at, a.status, a.type,
      COALESCE(a.amount_charged, d.consultation_fee, 0) AS amount,
      dp.full_name AS doctor_name, d.specialty, h.name AS hospital_name
    FROM public.appointments a
    JOIN public.doctors d ON d.id = a.doctor_id
    JOIN public.profiles dp ON dp.id = d.profile_id
    LEFT JOIN public.hospitals h ON h.id = a.hospital_id
    WHERE a.patient_id = auth.uid() AND a.status <> 'cancelled'
    ORDER BY a.scheduled_at DESC LIMIT 50
  ) q;

  SELECT COALESCE(jsonb_agg(row_to_json(q) ORDER BY q.booked_at DESC), '[]'::jsonb)
  INTO v_labs
  FROM (
    SELECT o.id, o.booked_at, o.status, l.name AS lab_name,
      COALESCE(SUM(t.price), 0) AS amount,
      COALESCE(array_agg(t.name) FILTER (WHERE t.name IS NOT NULL), ARRAY[]::text[]) AS tests
    FROM public.lab_orders o
    JOIN public.laboratories l ON l.id = o.lab_id
    LEFT JOIN public.lab_order_items i ON i.order_id = o.id
    LEFT JOIN public.lab_tests t ON t.id = i.test_id
    WHERE o.patient_id = auth.uid()
    GROUP BY o.id, o.booked_at, o.status, l.name
    ORDER BY o.booked_at DESC LIMIT 50
  ) q;

  SELECT COALESCE(jsonb_agg(row_to_json(q) ORDER BY q.updated_at DESC), '[]'::jsonb)
  INTO v_pharmacy
  FROM (
    SELECT s.id, s.updated_at, ph.name AS pharmacy_name, s.dispensed_total AS amount, s.receipt_code, s.is_partial
    FROM public.prescription_pharmacy_shares s
    JOIN public.pharmacies ph ON ph.id = s.pharmacy_id
    WHERE s.patient_id = auth.uid() AND s.status = 'fulfilled' AND s.dispensed_total > 0
    ORDER BY s.updated_at DESC LIMIT 50
  ) q;

  SELECT COALESCE(jsonb_agg(row_to_json(q) ORDER BY q.admitted_at DESC), '[]'::jsonb)
  INTO v_admissions
  FROM (
    SELECT a.id, a.admitted_at, a.discharged_at, h.name AS hospital_name, a.admission_reason, a.stay_fee_bdt AS amount, a.status
    FROM public.admissions a
    JOIN public.hospitals h ON h.id = a.hospital_id
    WHERE a.patient_id = auth.uid()
    ORDER BY a.admitted_at DESC LIMIT 25
  ) q;

  SELECT COALESCE(jsonb_agg(row_to_json(pt) ORDER BY pt.paid_at DESC), '[]'::jsonb)
  INTO v_payments
  FROM public.payment_transactions pt
  WHERE pt.patient_id = auth.uid();

  SELECT COALESCE(jsonb_agg(row_to_json(ic) ORDER BY ic.created_at DESC), '[]'::jsonb)
  INTO v_claims
  FROM public.insurance_claims ic
  WHERE ic.patient_id = auth.uid();

  RETURN jsonb_build_object(
    'appointments', v_appts,
    'lab_orders', v_labs,
    'pharmacy_shares', v_pharmacy,
    'admissions', v_admissions,
    'payments', v_payments,
    'claims', v_claims
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_care_payment(text, uuid, text),
  public.submit_insurance_claim(text, uuid, text),
  public.get_my_billing_summary() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.record_care_payment(text, uuid, text),
  public.submit_insurance_claim(text, uuid, text),
  public.get_my_billing_summary() TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Notification Preferences, Locale, Doctor Public Reviews & GDPR
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS notification_preferences jsonb NOT NULL DEFAULT '{"sms":true,"email":true,"web_push":true,"appointments":true,"labs":true,"refills":true,"emergency":true}'::jsonb,
  ADD COLUMN IF NOT EXISTS preferred_language text NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'Asia/Dhaka';

CREATE OR REPLACE FUNCTION public.get_doctor_public_reviews(p_doctor_id uuid)
RETURNS TABLE (
  rating smallint,
  comment text,
  reviewer_label text,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    af.rating,
    af.comment,
    COALESCE(split_part(p.full_name, ' ', 1), 'Patient') AS reviewer_label,
    af.created_at
  FROM public.appointment_feedback af
  JOIN public.appointments a ON a.id = af.appointment_id
  JOIN public.profiles p ON p.id = a.patient_id
  WHERE a.doctor_id = p_doctor_id
  ORDER BY af.created_at DESC
  LIMIT 25;
$$;

REVOKE ALL ON FUNCTION public.get_doctor_public_reviews(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.get_doctor_public_reviews(uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.export_my_personal_health_data()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  RETURN jsonb_build_object(
    'exported_at', now(),
    'profile', (SELECT row_to_json(p) FROM public.profiles p WHERE p.id = v_uid),
    'clinical_profile', (SELECT row_to_json(pp) FROM public.patient_profiles pp WHERE pp.profile_id = v_uid),
    'dependents', (SELECT COALESCE(jsonb_agg(row_to_json(d)), '[]'::jsonb) FROM public.patient_dependents d WHERE d.guardian_id = v_uid),
    'medical_records', (SELECT COALESCE(jsonb_agg(row_to_json(mr) ORDER BY mr.created_at DESC), '[]'::jsonb) FROM public.medical_records mr WHERE mr.patient_id = v_uid),
    'vaccinations', (SELECT COALESCE(jsonb_agg(row_to_json(v)), '[]'::jsonb) FROM public.vaccinations v WHERE v.patient_id = v_uid),
    'prescriptions', (SELECT COALESCE(jsonb_agg(row_to_json(rx)), '[]'::jsonb) FROM public.prescriptions rx WHERE rx.patient_id = v_uid),
    'referrals', (SELECT COALESCE(jsonb_agg(row_to_json(rf)), '[]'::jsonb) FROM public.clinical_referrals rf WHERE rf.patient_id = v_uid),
    'billing', public.get_my_billing_summary()
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.request_account_erasure(p_reason text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (
    v_uid,
    'gdpr.erasure_requested',
    'profiles',
    v_uid::text,
    jsonb_build_object('reason', left(COALESCE(trim(p_reason), ''), 300), 'requested_at', now())
  );

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  SELECT p.id, 'gdpr_erasure_request', 'GDPR erasure request logged',
    'User requested account erasure/export review.', jsonb_build_object('profile_id', v_uid, 'route', '/app/admin'), 'high'
  FROM public.profiles p WHERE p.role IN ('admin', 'super_admin')
  LIMIT 5;

  RETURN v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public.export_my_personal_health_data(), public.request_account_erasure(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.export_my_personal_health_data(), public.request_account_erasure(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Track 5: Blood Unit Bags, Donor Deferrals, Organ Custody & Admin Suite
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.blood_unit_bags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_id uuid NOT NULL REFERENCES public.blood_banks(id) ON DELETE CASCADE,
  bag_code text NOT NULL,
  blood_group public.blood_group NOT NULL,
  component_type text NOT NULL CHECK (component_type IN ('whole_blood', 'prbc', 'platelets', 'ffp', 'cryo')),
  collected_at date NOT NULL DEFAULT current_date,
  expires_at date NOT NULL,
  tti_status text NOT NULL DEFAULT 'pending' CHECK (tti_status IN ('pending', 'cleared', 'reactive')),
  crossmatch_patient_dhi text,
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'transfused', 'quarantined', 'discarded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bank_id, bag_code)
);

CREATE TABLE IF NOT EXISTS public.blood_donor_deferrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_id uuid NOT NULL REFERENCES public.blood_banks(id) ON DELETE CASCADE,
  donor_dhi text NOT NULL,
  deferral_type text NOT NULL CHECK (deferral_type IN ('temporary', 'permanent')),
  reason text NOT NULL,
  eligible_after date,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.blood_unit_bags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blood_donor_deferrals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS blood_bags_read ON public.blood_unit_bags;
CREATE POLICY blood_bags_read ON public.blood_unit_bags FOR SELECT USING (
  public.is_admin() OR bank_id IN (SELECT b.id FROM public.blood_banks b WHERE b.owner_id = auth.uid())
);

DROP POLICY IF EXISTS blood_deferrals_read ON public.blood_donor_deferrals;
CREATE POLICY blood_deferrals_read ON public.blood_donor_deferrals FOR SELECT USING (
  public.is_admin() OR bank_id IN (SELECT b.id FROM public.blood_banks b WHERE b.owner_id = auth.uid())
);

CREATE OR REPLACE FUNCTION public.add_blood_unit_bag(
  p_bank_id uuid,
  p_bag_code text,
  p_blood_group public.blood_group,
  p_component_type text,
  p_expires_at date,
  p_tti_status text DEFAULT 'cleared',
  p_crossmatch_patient_dhi text DEFAULT NULL
) RETURNS public.blood_unit_bags
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_bag public.blood_unit_bags%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.blood_banks b WHERE b.id = p_bank_id AND b.owner_id = auth.uid() AND b.verification = 'verified'
  ) THEN RAISE EXCEPTION 'verified blood bank required'; END IF;

  INSERT INTO public.blood_unit_bags (
    bank_id, bag_code, blood_group, component_type, expires_at, tti_status, crossmatch_patient_dhi,
    status
  ) VALUES (
    p_bank_id, upper(trim(p_bag_code)), p_blood_group, p_component_type, p_expires_at, p_tti_status,
    NULLIF(upper(trim(COALESCE(p_crossmatch_patient_dhi, ''))), ''),
    CASE WHEN p_tti_status = 'reactive' THEN 'quarantined' ELSE 'available' END
  ) RETURNING * INTO v_bag;

  RETURN v_bag;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_donor_deferral(
  p_bank_id uuid,
  p_donor_dhi text,
  p_deferral_type text,
  p_reason text,
  p_eligible_after date DEFAULT NULL
) RETURNS public.blood_donor_deferrals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_def public.blood_donor_deferrals%ROWTYPE;
  v_pat uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.blood_banks b WHERE b.id = p_bank_id AND b.owner_id = auth.uid() AND b.verification = 'verified'
  ) THEN RAISE EXCEPTION 'verified blood bank required'; END IF;

  INSERT INTO public.blood_donor_deferrals (bank_id, donor_dhi, deferral_type, reason, eligible_after)
  VALUES (p_bank_id, upper(trim(p_donor_dhi)), p_deferral_type, trim(p_reason), p_eligible_after)
  RETURNING * INTO v_def;

  SELECT id INTO v_pat FROM public.profiles WHERE upper(digital_health_id) = upper(trim(p_donor_dhi));
  IF v_pat IS NOT NULL THEN
    UPDATE public.blood_donors SET is_eligible = false, is_available = false WHERE profile_id = v_pat;
  END IF;

  RETURN v_def;
END;
$$;

-- Organ cold-ischemia, MELD/clinical urgency & custody transit tracking
ALTER TABLE public.organ_recipients
  ADD COLUMN IF NOT EXISTS meld_score int CHECK (meld_score BETWEEN 6 AND 40);

ALTER TABLE public.organ_matches
  ADD COLUMN IF NOT EXISTS procured_at timestamptz,
  ADD COLUMN IF NOT EXISTS cold_ischemia_limit_hours int DEFAULT 24,
  ADD COLUMN IF NOT EXISTS transit_stage text DEFAULT 'pending' CHECK (transit_stage IN ('pending', 'team_dispatched', 'procured', 'in_transit', 'arrived_or', 'transplanted')),
  ADD COLUMN IF NOT EXISTS transit_notes text;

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
  v_limit int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF public.current_role() NOT IN ('organ_authority', 'hospital', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'organ coordinator or hospital authority required';
  END IF;

  SELECT * INTO v_m FROM public.organ_matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organ match not found'; END IF;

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

REVOKE ALL ON FUNCTION public.add_blood_unit_bag(uuid, text, public.blood_group, text, date, text, text),
  public.record_donor_deferral(uuid, text, text, text, date),
  public.update_organ_transit(uuid, text, timestamptz, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.add_blood_unit_bag(uuid, text, public.blood_group, text, date, text, text),
  public.record_donor_deferral(uuid, text, text, text, date),
  public.update_organ_transit(uuid, text, timestamptz, text) TO authenticated;

-- Admin Governance RPCs (Users, Fleet, Research Ethics, Settings, Anomalies)
CREATE OR REPLACE FUNCTION public.get_admin_users(p_query text DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  full_name text,
  role public.app_role,
  digital_health_id text,
  city text,
  phone text,
  mfa_enabled boolean,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  RETURN QUERY
  SELECT p.id, p.full_name, p.role, p.digital_health_id, p.city, p.phone, p.mfa_enabled, p.created_at
  FROM public.profiles p
  WHERE p_query IS NULL OR trim(p_query) = ''
     OR p.full_name ILIKE '%' || trim(p_query) || '%'
     OR p.digital_health_id ILIKE '%' || trim(p_query) || '%'
  ORDER BY p.created_at DESC
  LIMIT 100;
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
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  UPDATE public.profiles SET role = p_role, updated_at = now() WHERE id = p_profile_id;
  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'user.role_updated', 'profiles', p_profile_id::text, jsonb_build_object('role', p_role));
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
  v_amb public.ambulances%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  IF NULLIF(trim(COALESCE(p_driver_dhi, '')), '') IS NOT NULL THEN
    SELECT id INTO v_driver FROM public.profiles WHERE upper(digital_health_id) = upper(trim(p_driver_dhi));
    IF v_driver IS NULL THEN RAISE EXCEPTION 'driver Digital Health ID not found'; END IF;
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

  RETURN v_amb;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_fleet()
RETURNS TABLE (
  id uuid,
  vehicle_no text,
  type text,
  hospital_id uuid,
  hospital_name text,
  driver_id uuid,
  driver_name text,
  equipment text[],
  status public.ambulance_status,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  RETURN QUERY
  SELECT a.id, a.vehicle_no, a.type, a.hospital_id, h.name, a.driver_id, p.full_name, a.equipment, a.status, a.updated_at
  FROM public.ambulances a
  LEFT JOIN public.hospitals h ON h.id = a.hospital_id
  LEFT JOIN public.profiles p ON p.id = a.driver_id
  ORDER BY a.updated_at DESC
  LIMIT 100;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_research_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  RETURN jsonb_build_object(
    'studies', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', rs.id,
        'title', rs.title,
        'purpose', rs.purpose,
        'status', rs.status,
        'scope_region', rs.scope_region,
        'researcher_name', p.full_name,
        'created_at', rs.created_at
      ) ORDER BY rs.created_at DESC), '[]'::jsonb)
      FROM public.research_studies rs
      LEFT JOIN public.profiles p ON p.id = rs.researcher_id
    ),
    'query_audits', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', rqa.id,
        'study_id', rqa.study_id,
        'researcher_name', p.full_name,
        'requested_region', rqa.requested_region,
        'diagnosis_filter', rqa.diagnosis_filter,
        'result_group_count', rqa.result_group_count,
        'queried_at', rqa.queried_at
      ) ORDER BY rqa.queried_at DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.research_query_audit ORDER BY queried_at DESC LIMIT 50) rqa
      LEFT JOIN public.profiles p ON p.id = rqa.researcher_id
    ),
    'settings', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('key', s.key, 'value', s.value) ORDER BY s.key), '[]'::jsonb)
      FROM public.settings s
    )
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
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
  IF p_status NOT IN ('pending', 'approved', 'rejected') THEN
    RAISE EXCEPTION 'invalid research study status';
  END IF;

  UPDATE public.research_studies
  SET status = p_status::public.study_status,
      scope_region = COALESCE(NULLIF(trim(COALESCE(p_scope_region, '')), ''), scope_region),
      approved_by = CASE WHEN p_status = 'approved' THEN auth.uid() ELSE approved_by END,
      approved_at = CASE WHEN p_status = 'approved' THEN now() ELSE approved_at END,
      updated_at = now()
  WHERE id = p_study_id;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (auth.uid(), 'research_study.' || p_status, 'research_studies', p_study_id::text, jsonb_build_object('status', p_status, 'scope_region', p_scope_region));

  RETURN p_study_id;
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
END;
$$;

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
    'ai_rate_limit_hits', (SELECT COUNT(*) FROM public.ai_rate_limits WHERE count >= 25),
    'sos_last_hour', (SELECT COUNT(*) FROM public.emergencies WHERE created_at >= now() - interval '1 hour'),
    'pending_erasure_requests', (SELECT COUNT(*) FROM public.audit_logs WHERE action = 'gdpr.erasure_requested' AND created_at >= now() - interval '30 days'),
    'er_diversion_hospitals', (SELECT COUNT(*) FROM public.hospitals WHERE er_diversion = true)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_users(text),
  public.admin_set_user_role(uuid, public.app_role),
  public.get_admin_fleet(),
  public.get_admin_research_overview(),
  public.admin_upsert_ambulance(text, text, uuid, text, text[], public.ambulance_status),
  public.admin_review_research_study(uuid, text, text),
  public.admin_upsert_setting(text, jsonb),
  public.get_admin_anomalies() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_users(text),
  public.admin_set_user_role(uuid, public.app_role),
  public.get_admin_fleet(),
  public.get_admin_research_overview(),
  public.admin_upsert_ambulance(text, text, uuid, text, text[], public.ambulance_status),
  public.admin_review_research_study(uuid, text, text),
  public.admin_upsert_setting(text, jsonb),
  public.get_admin_anomalies() TO authenticated;
