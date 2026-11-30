-- ============================================================================
-- Migration 0044: 10/10 Final Hardening — Payment Verification & Deduplication,
--   Insurance Claims Adjudication, GDPR Erasure Execution, Pending Governance,
--   and Server-Backed Prescription Verification
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Payment Verification & Duplicate Settlement Prevention
-- ---------------------------------------------------------------------------
ALTER TABLE public.payment_transactions
  DROP CONSTRAINT IF EXISTS payment_transactions_status_check;

ALTER TABLE public.payment_transactions
  ADD CONSTRAINT payment_transactions_status_check
  CHECK (status IN ('pending_verification', 'paid', 'refunded'));

ALTER TABLE public.payment_transactions
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS payment_transactions_active_ref_uidx
  ON public.payment_transactions (reference_type, reference_id)
  WHERE status IN ('pending_verification', 'paid');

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
  v_status text;
  v_sandbox_enabled boolean := false;
  v_verified_by uuid := NULL;
  v_verified_at timestamptz := NULL;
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
    IF NOT FOUND THEN RAISE EXCEPTION 'billable item not found for user'; END IF;
  ELSIF p_reference_type = 'lab_order' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.lab_orders o
      WHERE o.id = p_reference_id AND o.patient_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'billable item not found for user';
    END IF;
    SELECT COALESCE(SUM(t.price), 0) INTO v_amount
    FROM public.lab_orders o
    LEFT JOIN public.lab_order_items i ON i.order_id = o.id
    LEFT JOIN public.lab_tests t ON t.id = i.test_id
    WHERE o.id = p_reference_id AND o.patient_id = auth.uid();
  ELSIF p_reference_type = 'pharmacy_share' THEN
    SELECT s.dispensed_total INTO v_amount
    FROM public.prescription_pharmacy_shares s
    WHERE s.id = p_reference_id AND s.patient_id = auth.uid() AND s.status = 'fulfilled';
    IF NOT FOUND THEN RAISE EXCEPTION 'billable item not found for user'; END IF;
  ELSIF p_reference_type = 'admission' THEN
    SELECT a.stay_fee_bdt INTO v_amount
    FROM public.admissions a WHERE a.id = p_reference_id AND a.patient_id = auth.uid();
    IF NOT FOUND THEN RAISE EXCEPTION 'billable item not found for user'; END IF;
  ELSE
    RAISE EXCEPTION 'unsupported reference type';
  END IF;

  IF v_amount IS NULL THEN RAISE EXCEPTION 'billable item not found for user'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.payment_transactions
    WHERE reference_type = p_reference_type
      AND reference_id = p_reference_id
      AND status IN ('pending_verification', 'paid')
  ) THEN
    RAISE EXCEPTION 'settlement already exists for this billable item';
  END IF;

  SELECT (
    (jsonb_typeof(s.value) = 'object' AND s.value->'enabled' = 'true'::jsonb)
    OR s.value = 'true'::jsonb
  )
  INTO v_sandbox_enabled
  FROM public.settings s
  WHERE s.key = 'billing_sandbox_enabled';

  IF public.is_admin() THEN
    v_status := 'paid';
    v_verified_by := auth.uid();
    v_verified_at := now();
  ELSIF COALESCE(v_sandbox_enabled, false) AND p_payment_method IN ('card_sandbox', 'mobile_wallet_sandbox') THEN
    v_status := 'paid';
  ELSE
    v_status := 'pending_verification';
  END IF;

  v_inv := 'INV-' || TO_CHAR(now(), 'YYYYMMDD') || '-' || UPPER(LEFT(replace(gen_random_uuid()::text, '-', ''), 6));

  INSERT INTO public.payment_transactions (
    patient_id, reference_type, reference_id, amount_bdt, payment_method, status, invoice_number, verified_by, verified_at
  ) VALUES (
    auth.uid(), p_reference_type, p_reference_id, round(v_amount, 2), p_payment_method, v_status, v_inv, v_verified_by, v_verified_at
  ) RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_verify_care_payment(
  p_payment_id uuid,
  p_approve boolean
) RETURNS public.payment_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.payment_transactions%ROWTYPE;
  v_next_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin access required';
  END IF;

  SELECT * INTO v_row FROM public.payment_transactions WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'payment transaction not found'; END IF;

  v_next_status := CASE WHEN p_approve THEN 'paid' ELSE 'refunded' END;

  UPDATE public.payment_transactions
  SET status = v_next_status,
      verified_by = auth.uid(),
      verified_at = now()
  WHERE id = p_payment_id
  RETURNING * INTO v_row;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    CASE WHEN p_approve THEN 'payment.verified' ELSE 'payment.rejected' END,
    'payment_transactions',
    p_payment_id::text,
    jsonb_build_object('status', v_next_status, 'invoice_number', v_row.invoice_number)
  );

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    v_row.patient_id,
    'billing_payment_reviewed',
    CASE WHEN p_approve THEN 'Payment verified' ELSE 'Payment settlement declined' END,
    'Invoice ' || v_row.invoice_number || ' is now ' || v_next_status || '.',
    jsonb_build_object('payment_id', v_row.id, 'route', '/app/records'),
    'normal'
  );

  RETURN v_row;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Insurance Claims Deduplication & Adjudication
-- ---------------------------------------------------------------------------
ALTER TABLE public.insurance_claims
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewer_notes text;

CREATE UNIQUE INDEX IF NOT EXISTS insurance_claims_active_ref_uidx
  ON public.insurance_claims (reference_type, reference_id)
  WHERE status IN ('submitted', 'in_review', 'approved');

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
    FROM public.prescription_pharmacy_shares s WHERE s.id = p_reference_id AND s.patient_id = auth.uid();
    IF NOT FOUND THEN RAISE EXCEPTION 'referenced billing item not found or not owned by caller'; END IF;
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

CREATE OR REPLACE FUNCTION public.admin_adjudicate_insurance_claim(
  p_claim_id uuid,
  p_status text,
  p_approved_amount_bdt numeric DEFAULT 0,
  p_notes text DEFAULT NULL
) RETURNS public.insurance_claims
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claim public.insurance_claims%ROWTYPE;
  v_approved numeric(10,2);
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin access required';
  END IF;
  IF p_status NOT IN ('in_review', 'approved', 'declined') THEN
    RAISE EXCEPTION 'invalid claim adjudication status';
  END IF;

  SELECT * INTO v_claim FROM public.insurance_claims WHERE id = p_claim_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'insurance claim not found'; END IF;

  IF p_status = 'approved' THEN
    v_approved := LEAST(v_claim.claimed_amount_bdt, GREATEST(0::numeric, round(COALESCE(p_approved_amount_bdt, 0), 2)));
  ELSE
    v_approved := 0;
  END IF;

  UPDATE public.insurance_claims
  SET status = p_status,
      approved_amount_bdt = v_approved,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      reviewer_notes = NULLIF(trim(COALESCE(p_notes, '')), '')
  WHERE id = p_claim_id
  RETURNING * INTO v_claim;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    'insurance_claim.' || p_status,
    'insurance_claims',
    p_claim_id::text,
    jsonb_build_object('status', p_status, 'approved_amount_bdt', v_approved, 'notes', v_claim.reviewer_notes)
  );

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    v_claim.patient_id,
    'insurance_claim_reviewed',
    'Insurance claim ' || replace(p_status, '_', ' '),
    'Policy ' || v_claim.policy_no || ' status updated to ' || p_status || '.',
    jsonb_build_object('claim_id', v_claim.id, 'route', '/app/records'),
    'normal'
  );

  RETURN v_claim;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Admin Pending Governance Queue & GDPR Erasure Execution
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_pending_governance()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin access required';
  END IF;

  RETURN jsonb_build_object(
    'pending_payments', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', pt.id,
        'patient_id', pt.patient_id,
        'patient_name', p.full_name,
        'digital_health_id', p.digital_health_id,
        'reference_type', pt.reference_type,
        'reference_id', pt.reference_id,
        'amount_bdt', pt.amount_bdt,
        'payment_method', pt.payment_method,
        'invoice_number', pt.invoice_number,
        'created_at', pt.created_at
      ) ORDER BY pt.created_at ASC), '[]'::jsonb)
      FROM public.payment_transactions pt
      JOIN public.profiles p ON p.id = pt.patient_id
      WHERE pt.status = 'pending_verification'
    ),
    'pending_claims', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', ic.id,
        'patient_id', ic.patient_id,
        'patient_name', p.full_name,
        'digital_health_id', p.digital_health_id,
        'policy_provider', ic.policy_provider,
        'policy_no', ic.policy_no,
        'reference_type', ic.reference_type,
        'claimed_amount_bdt', ic.claimed_amount_bdt,
        'status', ic.status,
        'notes', ic.notes,
        'created_at', ic.created_at
      ) ORDER BY ic.created_at ASC), '[]'::jsonb)
      FROM public.insurance_claims ic
      JOIN public.profiles p ON p.id = ic.patient_id
      WHERE ic.status IN ('submitted', 'in_review')
    ),
    'erasure_requests', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'profile_id', req.profile_id,
        'full_name', p.full_name,
        'digital_health_id', p.digital_health_id,
        'role', p.role,
        'reason', req.reason,
        'requested_at', req.requested_at
      ) ORDER BY req.requested_at ASC), '[]'::jsonb)
      FROM (
        SELECT DISTINCT ON (al.record_id)
          al.record_id AS profile_id,
          al.new_data->>'reason' AS reason,
          al.created_at AS requested_at
        FROM public.audit_logs al
        WHERE al.action = 'gdpr.erasure_requested'
          AND al.record_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.audit_logs done
            WHERE done.action = 'gdpr.erasure_completed'
              AND done.record_id = al.record_id
              AND done.created_at >= al.created_at
          )
        ORDER BY al.record_id, al.created_at DESC
      ) req
      JOIN public.profiles p ON p.id::text = req.profile_id
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_execute_gdpr_erasure(
  p_profile_id uuid,
  p_notes text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target public.profiles%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin access required';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile not found'; END IF;
  IF v_target.role IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'administrative accounts cannot be erased through GDPR erasure';
  END IF;

  UPDATE public.profiles
  SET full_name = 'Erased User',
      phone = NULL,
      address = NULL,
      city = NULL,
      avatar_url = NULL,
      dob = NULL,
      gender = NULL,
      blood_group = NULL,
      lat = NULL,
      lng = NULL,
      emergency_contacts = '[]'::jsonb,
      updated_at = now()
  WHERE id = p_profile_id;

  UPDATE public.patient_profiles
  SET allergies = '{}'::text[],
      chronic_conditions = '{}'::text[],
      insurance = '{}'::jsonb,
      wearable_links = '{}'::jsonb
  WHERE profile_id = p_profile_id;

  UPDATE public.insurance_claims
  SET policy_provider = '[ERASED]',
      policy_no = '[ERASED]',
      notes = NULL
  WHERE patient_id = p_profile_id;

  DELETE FROM public.patient_dependents WHERE guardian_id = p_profile_id;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    'gdpr.erasure_completed',
    'profiles',
    p_profile_id::text,
    jsonb_build_object('notes', left(COALESCE(trim(p_notes), ''), 300), 'erased_at', now())
  );

  RETURN p_profile_id;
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

-- ---------------------------------------------------------------------------
-- 4. Server-Backed Prescription Verification RPC (Checksum + No Prefix Oracle)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._fnv1a32_base36(p_input text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
STRICT
SET search_path = public
AS $$
DECLARE
  v_hash bigint := 2166136261;
  v_len int := char_length(p_input);
  v_i int;
  v_code int;
  v_b36 text := '';
  v_alphabet text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
BEGIN
  FOR v_i IN 1..v_len LOOP
    v_code := ascii(substr(p_input, v_i, 1));
    v_hash := ((v_hash # v_code) * 16777619) & 4294967295;
  END LOOP;

  IF v_hash = 0 THEN
    v_b36 := '0';
  ELSE
    WHILE v_hash > 0 LOOP
      v_b36 := substr(v_alphabet, ((v_hash % 36)::int) + 1, 1) || v_b36;
      v_hash := v_hash / 36;
    END LOOP;
  END IF;

  RETURN left(lpad(v_b36, 6, '0'), 6);
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_prescription_code(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean text := upper(trim(COALESCE(p_code, '')));
  v_parts text[];
  v_rx_prefix text;
  v_dhi_suffix text;
  v_checksum text;
  v_rx public.prescriptions%ROWTYPE;
  v_pat public.profiles%ROWTYPE;
  v_doc public.doctors%ROWTYPE;
  v_item_count int := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF v_clean = '' THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Prescription not found or not accessible');
  END IF;

  IF v_clean ~* '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' THEN
    SELECT rx.* INTO v_rx
    FROM public.prescriptions rx
    JOIN public.doctors d ON d.id = rx.doctor_id
    WHERE rx.id = v_clean::uuid
      AND (
        public.is_admin()
        OR rx.patient_id = auth.uid()
        OR d.profile_id = auth.uid()
        OR EXISTS (
          SELECT 1
          FROM public.prescription_pharmacy_shares s
          JOIN public.pharmacies ph ON ph.id = s.pharmacy_id
          WHERE s.prescription_id = rx.id
            AND ph.owner_id = auth.uid()
            AND ph.verification = 'verified'
            AND s.status <> 'cancelled'
        )
      );
  ELSE
    v_parts := string_to_array(v_clean, '-');
    IF COALESCE(array_length(v_parts, 1), 0) = 4
       AND v_parts[1] = 'MSRX'
       AND length(v_parts[2]) = 6
       AND length(v_parts[3]) = 4
       AND length(v_parts[4]) = 6
    THEN
      v_rx_prefix := v_parts[2];
      v_dhi_suffix := v_parts[3];
      v_checksum := v_parts[4];

      SELECT rx.* INTO v_rx
      FROM public.prescriptions rx
      JOIN public.profiles p ON p.id = rx.patient_id
      JOIN public.doctors d ON d.id = rx.doctor_id
      CROSS JOIN LATERAL (
        SELECT
          upper(regexp_replace(rx.id::text, '[^a-zA-Z0-9]', '', 'g')) AS rx_clean,
          COALESCE(NULLIF(upper(regexp_replace(COALESCE(p.digital_health_id, ''), '[^a-zA-Z0-9]', '', 'g')), ''), 'ANON') AS dhi_clean
      ) norm
      WHERE rpad(left(norm.rx_clean, 6), 6, '0') = v_rx_prefix
        AND lpad(right(norm.dhi_clean, 4), 4, '0') = v_dhi_suffix
        AND public._fnv1a32_base36(norm.rx_clean || ':' || norm.dhi_clean || ':MEDSPHERE') = v_checksum
        AND (
          public.is_admin()
          OR rx.patient_id = auth.uid()
          OR d.profile_id = auth.uid()
          OR EXISTS (
            SELECT 1
            FROM public.prescription_pharmacy_shares s
            JOIN public.pharmacies ph ON ph.id = s.pharmacy_id
            WHERE s.prescription_id = rx.id
              AND ph.owner_id = auth.uid()
              AND ph.verification = 'verified'
              AND s.status <> 'cancelled'
          )
        )
      ORDER BY rx.created_at DESC
      LIMIT 1;
    END IF;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Prescription not found or not accessible');
  END IF;

  SELECT * INTO v_pat FROM public.profiles WHERE id = v_rx.patient_id;
  SELECT * INTO v_doc FROM public.doctors WHERE id = v_rx.doctor_id;
  SELECT COUNT(*) INTO v_item_count FROM public.prescription_items WHERE prescription_id = v_rx.id;

  RETURN jsonb_build_object(
    'valid', true,
    'prescription_id', v_rx.id,
    'status', v_rx.status,
    'issued_at', v_rx.created_at,
    'patient_name', v_pat.full_name,
    'patient_dhi_suffix', right(COALESCE(v_pat.digital_health_id, ''), 4),
    'doctor_specialty', v_doc.specialty,
    'item_count', v_item_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_care_payment(text, uuid, text),
  public.admin_verify_care_payment(uuid, boolean),
  public.submit_insurance_claim(text, uuid, text),
  public.admin_adjudicate_insurance_claim(uuid, text, numeric, text),
  public.admin_list_pending_governance(),
  public.admin_execute_gdpr_erasure(uuid, text),
  public.get_admin_anomalies(),
  public._fnv1a32_base36(text),
  public.verify_prescription_code(text) FROM public, anon;

GRANT EXECUTE ON FUNCTION public.record_care_payment(text, uuid, text),
  public.admin_verify_care_payment(uuid, boolean),
  public.submit_insurance_claim(text, uuid, text),
  public.admin_adjudicate_insurance_claim(uuid, text, numeric, text),
  public.admin_list_pending_governance(),
  public.admin_execute_gdpr_erasure(uuid, text),
  public.get_admin_anomalies(),
  public.verify_prescription_code(text) TO authenticated;
