-- ============================================================================
-- Migration 0042: Tracks 1-3 — Core Bug Fixes, Inpatient Care, Clinical Safety,
--                              ER Medical ID, Lab QC, and Pharmacy Safety
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Core Bug Fixes & Constraint Convergence
-- ---------------------------------------------------------------------------

-- 1a. Add missing updated_at to public.patient_profiles (0039 sync trigger + ehr.service.ts)
ALTER TABLE public.patient_profiles
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS trg_updated_at ON public.patient_profiles;
SELECT public.apply_updated_at('public.patient_profiles');

-- 1b. Fix dispatch_emergency_ambulance(uuid, uuid) column mismatch from 0039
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
    emergency_id, ambulance_id, operator_id, driver_id, status, distance_km
  ) VALUES (
    e.id, amb.id, auth.uid(), amb.driver_id, 'offered', distance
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
    jsonb_build_object('emergency_id', e.id, 'dispatch_id', result.id, 'ambulance_id', amb.id, 'route', '/app/ambulance'),
    'critical'
  );

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_emergency_ambulance(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_emergency_ambulance(uuid, uuid) TO authenticated;

-- 1c. Fix trg_notify_blood_request() typo (d.donations_count -> d.donation_count)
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
      WHERE d.is_eligible = true
        AND d.is_available = true
        AND p.role = 'citizen'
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

-- 1d. Fix update_transplant_schedule() so completed transplants mark match + recipient transplanted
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
  IF p_status NOT IN ('scheduled','completed','cancelled') THEN
    raise exception 'invalid transplant schedule status';
  END IF;

  SELECT * INTO s FROM public.transplant_schedules WHERE id = p_schedule_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transplant schedule not found'; END IF;

  IF public.current_role() NOT IN ('organ_authority','admin','super_admin')
     AND NOT EXISTS (
       SELECT 1 FROM public.hospitals h
       WHERE h.id = s.hospital_id AND h.owner_id = auth.uid() AND h.verification = 'verified'
     )
  THEN
    RAISE EXCEPTION 'transplant schedule access required';
  END IF;

  IF s.status = 'cancelled' AND p_status <> 'cancelled' THEN
    RAISE EXCEPTION 'cancelled schedules cannot be reopened';
  END IF;
  IF s.status = 'completed' AND p_status <> 'completed' THEN
    RAISE EXCEPTION 'completed schedules cannot be reopened';
  END IF;

  UPDATE public.transplant_schedules
  SET status = p_status,
      outcome_notes = CASE
        WHEN nullif(trim(p_outcome_notes), '') IS NOT NULL THEN trim(p_outcome_notes)
        ELSE outcome_notes
      END
  WHERE id = s.id
  RETURNING * INTO result;

  IF p_status = 'completed' THEN
    SELECT * INTO m FROM public.organ_matches WHERE id = s.match_id FOR UPDATE;
    IF FOUND THEN
      UPDATE public.organ_matches
      SET status = 'transplanted'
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

-- 1e. Align hospital_beds category/status checks with UI & housekeeping turnover ('cleaning', 'isolation')
DO $$
DECLARE r record;
BEGIN
  FOR r IN (
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.hospital_beds'::regclass
      AND contype = 'c'
  ) LOOP
    EXECUTE format('ALTER TABLE public.hospital_beds DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.hospital_beds
  ADD CONSTRAINT hospital_beds_category_check
    CHECK (category IN ('general','cabin','icu','hdu','emergency','maternity','pediatric','isolation','other')),
  ADD CONSTRAINT hospital_beds_status_check
    CHECK (status IN ('available','reserved','occupied','cleaning','maintenance','blocked'));

CREATE OR REPLACE FUNCTION public.set_hospital_bed_status(
  p_bed_id uuid,
  p_status text,
  p_notes text DEFAULT NULL
) RETURNS public.hospital_beds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b public.hospital_beds%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_status NOT IN ('available', 'cleaning', 'maintenance', 'blocked') THEN
    RAISE EXCEPTION 'unsupported housekeeping status';
  END IF;

  SELECT hb.* INTO b
  FROM public.hospital_beds hb
  JOIN public.hospitals h ON h.id = hb.hospital_id
  WHERE hb.id = p_bed_id AND (h.owner_id = auth.uid() OR public.is_admin())
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'hospital bed access required'; END IF;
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

REVOKE ALL ON FUNCTION public.set_hospital_bed_status(uuid, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_hospital_bed_status(uuid, text, text) TO authenticated;

-- 1f. Fix laboratory_members RLS visibility + pending laboratory status helper
DROP POLICY IF EXISTS lab_orders_rw ON public.lab_orders;
CREATE POLICY lab_orders_rw ON public.lab_orders FOR ALL USING (
  patient_id = auth.uid()
  OR public.is_admin()
  OR public.laboratory_staff_role(lab_id, auth.uid()) IS NOT NULL
  OR doctor_id = (SELECT id FROM public.doctors WHERE profile_id = auth.uid())
);

DROP POLICY IF EXISTS lab_items_rw ON public.lab_order_items;
CREATE POLICY lab_items_rw ON public.lab_order_items FOR ALL USING (
  EXISTS (
    SELECT 1 FROM public.lab_orders o
    WHERE o.id = order_id AND (
      o.patient_id = auth.uid()
      OR public.is_admin()
      OR public.laboratory_staff_role(o.lab_id, auth.uid()) IS NOT NULL
      OR o.doctor_id = (SELECT id FROM public.doctors WHERE profile_id = auth.uid())
    )
  )
);

ALTER TABLE public.laboratories
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.get_my_laboratory_status()
RETURNS TABLE (
  id uuid,
  name text,
  city text,
  license_no text,
  verification public.verification_status
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT l.id, l.name, l.city, l.license_no, l.verification
  FROM public.laboratories l
  WHERE l.owner_id = auth.uid()
  ORDER BY l.created_at DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_my_laboratory_status() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_my_laboratory_status() TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Pharmacy Batch/Expiry, Delivery Contact Projection & Substitutions
-- ---------------------------------------------------------------------------

ALTER TABLE public.pharmacy_inventory
  ADD COLUMN IF NOT EXISTS batch_no text,
  ADD COLUMN IF NOT EXISTS expires_at date;

ALTER TABLE public.medicines
  ADD COLUMN IF NOT EXISTS is_controlled boolean NOT NULL DEFAULT false;

ALTER TABLE public.prescription_pharmacy_shares
  ADD COLUMN IF NOT EXISTS is_partial boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS dispensed_total numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dispensed_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS receipt_code text;

DROP FUNCTION IF EXISTS public.set_pharmacy_inventory(uuid, uuid, int, numeric);
CREATE OR REPLACE FUNCTION public.set_pharmacy_inventory(
  p_pharmacy_id uuid,
  p_medicine_id uuid,
  p_quantity int,
  p_price numeric,
  p_batch_no text DEFAULT NULL,
  p_expires_at date DEFAULT NULL
) RETURNS public.pharmacy_inventory
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pharmacy public.pharmacies%rowtype;
  result public.pharmacy_inventory%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF p_quantity < 0 OR p_price < 0 THEN RAISE EXCEPTION 'quantity and price must be non-negative'; END IF;

  SELECT * INTO pharmacy
  FROM public.pharmacies
  WHERE id = p_pharmacy_id AND owner_id = auth.uid() AND verification = 'verified'
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'verified pharmacy access required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.medicines WHERE id = p_medicine_id) THEN
    RAISE EXCEPTION 'medicine not found';
  END IF;

  INSERT INTO public.pharmacy_inventory(pharmacy_id, medicine_id, quantity, price, batch_no, expires_at, updated_at)
  VALUES (
    p_pharmacy_id, p_medicine_id, p_quantity, round(p_price, 2),
    NULLIF(trim(COALESCE(p_batch_no, '')), ''), p_expires_at, now()
  )
  ON CONFLICT (pharmacy_id, medicine_id)
  DO UPDATE SET
    quantity = EXCLUDED.quantity,
    price = EXCLUDED.price,
    batch_no = COALESCE(EXCLUDED.batch_no, public.pharmacy_inventory.batch_no),
    expires_at = COALESCE(EXCLUDED.expires_at, public.pharmacy_inventory.expires_at),
    updated_at = now()
  RETURNING * INTO result;

  INSERT INTO public.audit_logs(actor_id, action, table_name, record_id, new_data)
  VALUES(auth.uid(), 'pharmacy_inventory.adjusted', 'pharmacy_inventory',
    p_pharmacy_id::text || ':' || p_medicine_id::text,
    jsonb_build_object('quantity', p_quantity, 'price', round(p_price, 2), 'batch_no', result.batch_no, 'expires_at', result.expires_at));

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.set_pharmacy_inventory(uuid, uuid, int, numeric, text, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_pharmacy_inventory(uuid, uuid, int, numeric, text, date) TO authenticated;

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
    WHERE ph.id = p_pharmacy_id AND ph.owner_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'pharmacy access denied';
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
  WHERE s.pharmacy_id = p_pharmacy_id
    AND s.status IN ('shared', 'accepted', 'ready', 'fulfilled')
  ORDER BY s.updated_at DESC
  LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.get_pharmacy_incoming_prescriptions(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_incoming_prescriptions(uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.fulfill_prescription_share(uuid);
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

    IF rec.expires_at IS NOT NULL AND rec.expires_at < current_date THEN
      RAISE EXCEPTION 'Cannot dispense expired stock batch for %', rec.medicine_name;
    END IF;

    IF COALESCE(rec.quantity, 0) > 0 THEN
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

REVOKE ALL ON FUNCTION public.fulfill_prescription_share(uuid, boolean, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fulfill_prescription_share(uuid, boolean, text) TO authenticated;

CREATE TABLE IF NOT EXISTS public.prescription_substitutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  share_id uuid NOT NULL REFERENCES public.prescription_pharmacy_shares(id) ON DELETE CASCADE,
  prescription_id uuid NOT NULL REFERENCES public.prescriptions(id) ON DELETE CASCADE,
  prescription_item_id uuid NOT NULL REFERENCES public.prescription_items(id) ON DELETE CASCADE,
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  suggested_medicine_id uuid NOT NULL REFERENCES public.medicines(id),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  doctor_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.prescription_substitutions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS substitutions_read ON public.prescription_substitutions;
CREATE POLICY substitutions_read ON public.prescription_substitutions FOR SELECT USING (
  patient_id = auth.uid()
  OR public.is_admin()
  OR doctor_id = (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
  OR pharmacy_id IN (SELECT ph.id FROM public.pharmacies ph WHERE ph.owner_id = auth.uid())
);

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
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF public.current_role() <> 'pharmacy' THEN RAISE EXCEPTION 'pharmacy role required'; END IF;

  SELECT s.* INTO v_share
  FROM public.prescription_pharmacy_shares s
  JOIN public.pharmacies ph ON ph.id = s.pharmacy_id
  WHERE s.id = p_share_id AND ph.owner_id = auth.uid() AND ph.verification = 'verified';
  IF NOT FOUND THEN RAISE EXCEPTION 'verified pharmacy share required'; END IF;

  SELECT * INTO v_rx FROM public.prescriptions WHERE id = v_share.prescription_id;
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
  IF v_doc_user IS NOT NULL THEN
    INSERT INTO public.notifications(user_id, type, title, body, data, priority)
    VALUES (
      v_doc_user,
      'pharmacy_substitution_request',
      'Pharmacy generic/alternative request',
      left(trim(p_reason), 200),
      jsonb_build_object('substitution_id', v_sub.id, 'route', '/app/doctor/patients'),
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
  v_ph_owner uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT d.id INTO v_doc_id FROM public.doctors d WHERE d.profile_id = auth.uid() AND d.verification = 'verified';
  IF v_doc_id IS NULL THEN RAISE EXCEPTION 'verified prescriber required'; END IF;

  SELECT * INTO v_sub FROM public.prescription_substitutions WHERE id = p_sub_id AND doctor_id = v_doc_id FOR UPDATE;
  IF NOT FOUND OR v_sub.status <> 'pending' THEN RAISE EXCEPTION 'pending substitution request not found'; END IF;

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

  RETURN v_sub;
END;
$$;

REVOKE ALL ON FUNCTION public.request_prescription_substitution(uuid, uuid, uuid, text),
  public.respond_prescription_substitution(uuid, boolean, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.request_prescription_substitution(uuid, uuid, uuid, text),
  public.respond_prescription_substitution(uuid, boolean, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Doctor <-> Hospital Privileging, Inpatient Rounding/MAR, Referrals & OT
-- ---------------------------------------------------------------------------

-- 3a. Preserve doctor verification when affiliation RPC sets doctors.hospital_id cleanly
CREATE OR REPLACE FUNCTION public.protect_doctor_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN RETURN NEW; END IF;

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

CREATE TABLE IF NOT EXISTS public.hospital_doctor_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
  hospital_id uuid NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'revoked')),
  notes text,
  reviewed_by uuid REFERENCES public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS hospital_doctor_req_pending_idx
  ON public.hospital_doctor_requests(doctor_id, hospital_id)
  WHERE status = 'pending';

ALTER TABLE public.hospital_doctor_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hdr_select ON public.hospital_doctor_requests;
CREATE POLICY hdr_select ON public.hospital_doctor_requests FOR SELECT USING (
  public.is_admin()
  OR doctor_id = (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
  OR hospital_id IN (SELECT h.id FROM public.hospitals h WHERE h.owner_id = auth.uid())
);

CREATE OR REPLACE FUNCTION public.request_hospital_affiliation(
  p_hospital_id uuid,
  p_notes text DEFAULT NULL
) RETURNS public.hospital_doctor_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc public.doctors%ROWTYPE;
  v_hosp public.hospitals%ROWTYPE;
  v_req public.hospital_doctor_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT * INTO v_doc FROM public.doctors WHERE profile_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'doctor profile required'; END IF;

  SELECT * INTO v_hosp FROM public.hospitals WHERE id = p_hospital_id AND verification = 'verified';
  IF NOT FOUND THEN RAISE EXCEPTION 'verified hospital required'; END IF;

  INSERT INTO public.hospital_doctor_requests (doctor_id, hospital_id, notes)
  VALUES (v_doc.id, v_hosp.id, NULLIF(trim(COALESCE(p_notes, '')), ''))
  ON CONFLICT (doctor_id, hospital_id) WHERE status = 'pending'
  DO UPDATE SET notes = COALESCE(EXCLUDED.notes, public.hospital_doctor_requests.notes)
  RETURNING * INTO v_req;

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    v_hosp.owner_id,
    'hospital_doctor_affiliation',
    'Doctor privileging request',
    'A doctor (' || v_doc.specialty || ') requested hospital roster affiliation.',
    jsonb_build_object('request_id', v_req.id, 'route', '/app/hospital/inpatient'),
    'normal'
  );

  RETURN v_req;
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
  WHERE r.id = p_request_id AND (h.owner_id = auth.uid() OR public.is_admin())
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

REVOKE ALL ON FUNCTION public.request_hospital_affiliation(uuid, text),
  public.review_hospital_affiliation(uuid, boolean, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.request_hospital_affiliation(uuid, text),
  public.review_hospital_affiliation(uuid, boolean, text) TO authenticated;

-- 3b. Inpatient Clinician Rounds, Vitals, MAR & Structured Discharge Summary
DROP POLICY IF EXISTS admissions_read ON public.admissions;
CREATE POLICY admissions_read ON public.admissions FOR SELECT USING (
  patient_id = auth.uid()
  OR public.is_admin()
  OR hospital_id IN (SELECT id FROM public.hospitals WHERE owner_id = auth.uid())
  OR doctor_id = (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
);

ALTER TABLE public.admissions
  ADD COLUMN IF NOT EXISTS discharge_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS stay_fee_bdt numeric(10,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.inpatient_care_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admission_id uuid NOT NULL REFERENCES public.admissions(id) ON DELETE CASCADE,
  hospital_id uuid NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id),
  author_name text NOT NULL,
  author_role text NOT NULL,
  entry_type text NOT NULL CHECK (entry_type IN ('round_note', 'vitals', 'mar', 'nursing_note')),
  vitals jsonb NOT NULL DEFAULT '{}'::jsonb,
  medication_name text,
  dose text,
  mar_status text CHECK (mar_status IN ('given', 'held', 'refused', 'scheduled')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS inpatient_entries_adm_idx
  ON public.inpatient_care_entries(admission_id, created_at DESC);

ALTER TABLE public.inpatient_care_entries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ice_select ON public.inpatient_care_entries;
CREATE POLICY ice_select ON public.inpatient_care_entries FOR SELECT USING (
  patient_id = auth.uid()
  OR public.is_admin()
  OR hospital_id IN (SELECT id FROM public.hospitals WHERE owner_id = auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.admissions a
    JOIN public.doctors d ON d.id = a.doctor_id
    WHERE a.id = admission_id AND d.profile_id = auth.uid()
  )
);

CREATE OR REPLACE FUNCTION public.get_doctor_inpatient_admissions()
RETURNS TABLE (
  admission_id uuid,
  hospital_id uuid,
  hospital_name text,
  patient_id uuid,
  patient_name text,
  bed_number text,
  ward_name text,
  bed_category text,
  admission_reason text,
  status text,
  admitted_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT d.id INTO v_doc_id FROM public.doctors d WHERE d.profile_id = auth.uid();
  IF v_doc_id IS NULL THEN RAISE EXCEPTION 'doctor profile required'; END IF;

  RETURN QUERY
  SELECT
    a.id, a.hospital_id, h.name, a.patient_id, a.patient_name_snapshot,
    hb.bed_number, hb.ward_name, hb.category, a.admission_reason, a.status, a.admitted_at
  FROM public.admissions a
  JOIN public.hospitals h ON h.id = a.hospital_id
  LEFT JOIN public.hospital_beds hb ON hb.id = a.bed_id
  WHERE a.doctor_id = v_doc_id AND a.status IN ('admitted', 'transferred')
  ORDER BY a.admitted_at DESC
  LIMIT 100;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_inpatient_care_entry(
  p_admission_id uuid,
  p_entry_type text,
  p_vitals jsonb DEFAULT '{}'::jsonb,
  p_medication_name text DEFAULT NULL,
  p_dose text DEFAULT NULL,
  p_mar_status text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS public.inpatient_care_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_adm public.admissions%ROWTYPE;
  v_prof public.profiles%ROWTYPE;
  v_doc_id uuid;
  v_entry public.inpatient_care_entries%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT * INTO v_adm FROM public.admissions WHERE id = p_admission_id AND status = 'admitted';
  IF NOT FOUND THEN RAISE EXCEPTION 'active admission not found'; END IF;

  SELECT d.id INTO v_doc_id FROM public.doctors d WHERE d.profile_id = auth.uid();
  IF NOT public.is_admin()
     AND NOT EXISTS (SELECT 1 FROM public.hospitals h WHERE h.id = v_adm.hospital_id AND h.owner_id = auth.uid())
     AND (v_doc_id IS NULL OR v_adm.doctor_id IS DISTINCT FROM v_doc_id) THEN
    RAISE EXCEPTION 'assigned clinician or hospital access required';
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE id = auth.uid();
  INSERT INTO public.inpatient_care_entries (
    admission_id, hospital_id, patient_id, author_id, author_name, author_role,
    entry_type, vitals, medication_name, dose, mar_status, notes
  ) VALUES (
    v_adm.id, v_adm.hospital_id, v_adm.patient_id, auth.uid(), v_prof.full_name, v_prof.role::text,
    p_entry_type, COALESCE(p_vitals, '{}'::jsonb), NULLIF(trim(COALESCE(p_medication_name, '')), ''),
    NULLIF(trim(COALESCE(p_dose, '')), ''), NULLIF(trim(COALESCE(p_mar_status, '')), ''),
    NULLIF(trim(COALESCE(p_notes, '')), '')
  ) RETURNING * INTO v_entry;

  RETURN v_entry;
END;
$$;

DROP FUNCTION IF EXISTS public.discharge_admission(uuid, text);
CREATE OR REPLACE FUNCTION public.discharge_admission(
  p_admission_id uuid,
  p_discharge_notes text DEFAULT NULL,
  p_discharge_summary jsonb DEFAULT NULL,
  p_stay_fee_bdt numeric DEFAULT 0
) RETURNS public.admissions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  a public.admissions%rowtype;
  v_doc_id uuid;
  v_region text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT d.id INTO v_doc_id FROM public.doctors d WHERE d.profile_id = auth.uid();

  SELECT a.* INTO a
  FROM public.admissions a
  JOIN public.hospitals h ON h.id = a.hospital_id
  WHERE a.id = p_admission_id
    AND (h.owner_id = auth.uid() OR public.is_admin() OR (v_doc_id IS NOT NULL AND a.doctor_id = v_doc_id))
  FOR UPDATE;

  IF NOT FOUND OR a.status <> 'admitted' THEN RAISE EXCEPTION 'active admission not found'; END IF;

  UPDATE public.hospital_beds
  SET status = 'cleaning', updated_at = now()
  WHERE id = a.bed_id AND status = 'occupied';

  UPDATE public.admissions
  SET status = 'discharged',
      discharged_at = now(),
      discharge_notes = NULLIF(trim(COALESCE(p_discharge_notes, '')), ''),
      discharge_summary = COALESCE(p_discharge_summary, discharge_summary),
      stay_fee_bdt = GREATEST(0, round(COALESCE(p_stay_fee_bdt, 0), 2)),
      updated_at = now()
  WHERE id = a.id
  RETURNING * INTO a;

  SELECT COALESCE(region_id, 'national') INTO v_region FROM public.profiles WHERE id = a.patient_id;
  INSERT INTO public.medical_records (
    patient_id, doctor_id, type, title, diagnosis, notes, care_plan, region_id
  ) VALUES (
    a.patient_id,
    a.doctor_id,
    'note',
    'Inpatient Discharge Summary',
    NULLIF(COALESCE(p_discharge_summary->>'primary_diagnosis', ''), ''),
    COALESCE(NULLIF(trim(COALESCE(p_discharge_notes, '')), ''), NULLIF(COALESCE(p_discharge_summary->>'hospital_course', ''), ''), 'Discharged from inpatient care.'),
    NULLIF(COALESCE(p_discharge_summary->>'follow_up_instructions', ''), ''),
    COALESCE(v_region, 'national')
  );

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    a.patient_id,
    'inpatient_discharged',
    'Discharge summary available',
    COALESCE(a.discharge_notes, 'Your inpatient discharge summary is available in Medical Records.'),
    jsonb_build_object('admission_id', a.id, 'route', '/app/records'),
    'high'
  );

  RETURN a;
END;
$$;

REVOKE ALL ON FUNCTION public.get_doctor_inpatient_admissions(),
  public.add_inpatient_care_entry(uuid, text, jsonb, text, text, text, text),
  public.discharge_admission(uuid, text, jsonb, numeric) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_doctor_inpatient_admissions(),
  public.add_inpatient_care_entry(uuid, text, jsonb, text, text, text, text),
  public.discharge_admission(uuid, text, jsonb, numeric) TO authenticated;

-- 3c. Inpatient & Walk-In Hospital Lab Ordering + Unified Hospital Lab Feed
ALTER TABLE public.lab_orders
  ADD COLUMN IF NOT EXISTS hospital_id uuid REFERENCES public.hospitals(id),
  ADD COLUMN IF NOT EXISTS admission_id uuid REFERENCES public.admissions(id);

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
  v_doc_id uuid;
  v_ord public.lab_orders%ROWTYPE;
  v_tid uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT d.id INTO v_doc_id FROM public.doctors d WHERE d.profile_id = auth.uid() AND d.verification = 'verified';
  SELECT * INTO v_adm FROM public.admissions WHERE id = p_admission_id AND status = 'admitted';
  IF NOT FOUND THEN RAISE EXCEPTION 'active admission not found'; END IF;

  IF NOT public.is_admin()
     AND NOT EXISTS (SELECT 1 FROM public.hospitals h WHERE h.id = v_adm.hospital_id AND h.owner_id = auth.uid())
     AND (v_doc_id IS NULL OR v_adm.doctor_id IS DISTINCT FROM v_doc_id) THEN
    RAISE EXCEPTION 'inpatient order authorization required';
  END IF;

  INSERT INTO public.lab_orders (patient_id, doctor_id, lab_id, hospital_id, admission_id, priority, status)
  VALUES (v_adm.patient_id, v_adm.doctor_id, p_lab_id, v_adm.hospital_id, v_adm.id, COALESCE(p_priority, 'standard'), 'pending')
  RETURNING * INTO v_ord;

  FOREACH v_tid IN ARRAY p_test_ids LOOP
    INSERT INTO public.lab_order_items (order_id, test_id, specimen_barcode)
    VALUES (v_ord.id, v_tid, 'ACC-' || UPPER(LEFT(replace(gen_random_uuid()::text, '-', ''), 8)));
  END LOOP;

  RETURN v_ord;
END;
$$;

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
    ORDER BY r.order_id, r.test_id, r.created_at DESC
  )
  SELECT
    o.id, o.appointment_id, o.admission_id, o.patient_id, p.full_name,
    o.doctor_id, dp.full_name,
    o.lab_id, l.name, o.priority, o.status, o.booked_at,
    i.test_id, t.code, t.name, i.sample_status, i.specimen_barcode, i.collected_at,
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

REVOKE ALL ON FUNCTION public.create_lab_order_for_inpatient(uuid, uuid, urgency_level, uuid[]),
  public.get_hospital_all_lab_orders(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.create_lab_order_for_inpatient(uuid, uuid, urgency_level, uuid[]),
  public.get_hospital_all_lab_orders(uuid) TO authenticated;

-- 3d. Walk-In / ER Triage Queue, OR/OT Procedure Scheduling & Closed-Loop Specialist Referrals
CREATE TABLE IF NOT EXISTS public.procedure_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id uuid NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.profiles(id),
  doctor_id uuid REFERENCES public.doctors(id),
  ot_room text NOT NULL,
  procedure_name text NOT NULL,
  scheduled_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.procedure_schedules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS proc_sched_read ON public.procedure_schedules;
CREATE POLICY proc_sched_read ON public.procedure_schedules FOR SELECT USING (
  patient_id = auth.uid()
  OR public.is_admin()
  OR hospital_id IN (SELECT id FROM public.hospitals WHERE owner_id = auth.uid())
  OR doctor_id = (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
);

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
    SELECT 1 FROM public.hospitals h WHERE h.id = p_hospital_id AND h.owner_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'hospital access required';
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
  v_token int;
  v_apt public.appointments%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT public.is_admin() AND NOT EXISTS (
    SELECT 1 FROM public.hospitals h WHERE h.id = p_hospital_id AND h.owner_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'hospital access required';
  END IF;
  IF p_acuity_level < 1 OR p_acuity_level > 5 THEN
    RAISE EXCEPTION 'ESI acuity level must be between 1 and 5';
  END IF;

  SELECT id INTO v_pat FROM public.profiles WHERE upper(digital_health_id) = upper(trim(p_patient_dhi));
  IF v_pat IS NULL THEN RAISE EXCEPTION 'patient Digital Health ID not found'; END IF;
  SELECT * INTO v_doc FROM public.doctors WHERE id = p_doctor_id AND verification = 'verified';
  IF NOT FOUND THEN RAISE EXCEPTION 'verified doctor required'; END IF;

  SELECT COALESCE(MAX(token_number), 0) + 1 INTO v_token
  FROM public.appointments
  WHERE doctor_id = v_doc.id AND day = (now() AT TIME ZONE 'utc')::date;

  INSERT INTO public.appointments (
    patient_id, doctor_id, hospital_id, scheduled_at, duration_min, type, status, token_number, reason
  ) VALUES (
    v_pat, v_doc.id, p_hospital_id, now(), 15, 'clinic', 'checked_in', v_token,
    '[ESI-' || p_acuity_level::text || ' Walk-in] ' || trim(p_reason)
  ) RETURNING * INTO v_apt;

  RETURN v_apt;
END;
$$;

CREATE TABLE IF NOT EXISTS public.clinical_referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  referring_doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
  appointment_id uuid REFERENCES public.appointments(id),
  target_specialty text NOT NULL,
  target_doctor_id uuid REFERENCES public.doctors(id),
  urgency urgency_level NOT NULL DEFAULT 'standard',
  clinical_summary text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'booked', 'completed', 'cancelled')),
  booked_appointment_id uuid REFERENCES public.appointments(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.clinical_referrals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS referrals_read ON public.clinical_referrals;
CREATE POLICY referrals_read ON public.clinical_referrals FOR SELECT USING (
  patient_id = auth.uid()
  OR public.is_admin()
  OR referring_doctor_id = (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
  OR target_doctor_id = (SELECT d.id FROM public.doctors d WHERE d.profile_id = auth.uid())
);

CREATE OR REPLACE FUNCTION public.create_clinical_referral(
  p_appointment_id uuid,
  p_target_specialty text,
  p_target_doctor_id uuid DEFAULT NULL,
  p_urgency urgency_level DEFAULT 'standard',
  p_clinical_summary text DEFAULT ''
) RETURNS public.clinical_referrals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc_id uuid;
  v_apt public.appointments%ROWTYPE;
  v_ref public.clinical_referrals%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT d.id INTO v_doc_id FROM public.doctors d WHERE d.profile_id = auth.uid() AND d.verification = 'verified';
  IF v_doc_id IS NULL THEN RAISE EXCEPTION 'verified clinician required'; END IF;

  SELECT * INTO v_apt FROM public.appointments WHERE id = p_appointment_id AND doctor_id = v_doc_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'appointment access required'; END IF;

  INSERT INTO public.clinical_referrals (
    patient_id, referring_doctor_id, appointment_id, target_specialty, target_doctor_id, urgency, clinical_summary
  ) VALUES (
    v_apt.patient_id, v_doc_id, v_apt.id, trim(p_target_specialty), p_target_doctor_id, p_urgency, trim(p_clinical_summary)
  ) RETURNING * INTO v_ref;

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    v_apt.patient_id,
    'clinical_referral_issued',
    'Specialist referral issued (' || trim(p_target_specialty) || ')',
    left(trim(p_clinical_summary), 200),
    jsonb_build_object('referral_id', v_ref.id, 'route', '/app/records'),
    'high'
  );

  RETURN v_ref;
END;
$$;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS intake_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS referral_id uuid,
  ADD COLUMN IF NOT EXISTS dependent_id uuid;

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

  UPDATE public.appointments
  SET intake_json = COALESCE(p_intake_json, '{}'::jsonb),
      referral_id = COALESCE(p_referral_id, referral_id),
      dependent_id = COALESCE(p_dependent_id, dependent_id)
  WHERE id = p_appointment_id AND patient_id = auth.uid()
  RETURNING * INTO v_apt;

  IF NOT FOUND THEN RAISE EXCEPTION 'appointment not found'; END IF;

  IF p_referral_id IS NOT NULL THEN
    UPDATE public.clinical_referrals
    SET status = 'booked', booked_appointment_id = v_apt.id
    WHERE id = p_referral_id AND patient_id = auth.uid() AND status = 'open';
  END IF;

  RETURN v_apt;
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_hospital_procedure(uuid, text, uuid, text, text, timestamptz, text),
  public.walk_in_triage_appointment(uuid, text, uuid, smallint, text),
  public.create_clinical_referral(uuid, text, uuid, urgency_level, text),
  public.attach_appointment_context(uuid, jsonb, uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.schedule_hospital_procedure(uuid, text, uuid, text, text, timestamptz, text),
  public.walk_in_triage_appointment(uuid, text, uuid, smallint, text),
  public.create_clinical_referral(uuid, text, uuid, urgency_level, text),
  public.attach_appointment_context(uuid, jsonb, uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Emergency Medical ID, Silent SOS, ER Diversion & Lab Barcodes / Panic / QC
-- ---------------------------------------------------------------------------

ALTER TABLE public.hospitals
  ADD COLUMN IF NOT EXISTS er_diversion boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS trauma_level smallint CHECK (trauma_level BETWEEN 1 AND 4),
  ADD COLUMN IF NOT EXISTS er_capabilities text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.emergencies
  ADD COLUMN IF NOT EXISTS silent_mode boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS emergency_notes text;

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
  WHERE id = p_hospital_id AND (owner_id = auth.uid() OR public.is_admin())
  RETURNING * INTO v_h;
  IF NOT FOUND THEN RAISE EXCEPTION 'hospital access required'; END IF;
  RETURN v_h;
END;
$$;

DROP FUNCTION IF EXISTS public.list_verified_er_hospitals(text);
CREATE OR REPLACE FUNCTION public.list_verified_er_hospitals(p_city text DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  name text,
  city text,
  phone text,
  beds_available int,
  icu_available int,
  emergency_capacity int,
  er_diversion boolean,
  trauma_level smallint,
  lat double precision,
  lng double precision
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
  SELECT h.id, h.name, h.city, h.phone, h.beds_available, h.icu_available, h.emergency_capacity,
         h.er_diversion, h.trauma_level, h.lat, h.lng
  FROM public.hospitals h
  WHERE h.verification = 'verified'
    AND (p_city IS NULL OR trim(p_city) = '' OR lower(COALESCE(h.city, '')) = lower(trim(p_city)))
  ORDER BY h.er_diversion ASC, (h.icu_available + h.beds_available) DESC, h.name ASC
  LIMIT 50;
END;
$$;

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
      JOIN public.emergency_agency_members m ON m.agency_id = ad.agency_id AND m.active = true
      WHERE ad.emergency_id = v_e.id AND m.profile_id = auth.uid()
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
    v_e.id,
    p.digital_health_id,
    p.full_name,
    p.blood_group,
    p.gender,
    COALESCE(pp.allergies, '{}'::text[]),
    COALESCE(pp.chronic_conditions, '{}'::text[]),
    COALESCE(p.emergency_contacts, '[]'::jsonb),
    v_e.silent_mode,
    v_e.emergency_notes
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
DECLARE v_e public.emergencies%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT * INTO v_e FROM public.emergencies
  WHERE id = p_emergency_id AND reporter_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'emergency not found'; END IF;
  IF v_e.status <> 'active' THEN
    RAISE EXCEPTION 'Cannot cancel once a responder unit has been dispatched; contact operator';
  END IF;

  UPDATE public.emergencies
  SET status = 'cancelled',
      updated_at = now(),
      log = log || jsonb_build_array(jsonb_build_object('at', now(), 'event', 'reporter_cancelled', 'reason', p_reason, 'by', auth.uid()))
  WHERE id = v_e.id
  RETURNING * INTO v_e;

  RETURN v_e;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_emergency_silent_mode(
  p_emergency_id uuid,
  p_silent boolean,
  p_notes text DEFAULT NULL
) RETURNS public.emergencies
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_e public.emergencies%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  UPDATE public.emergencies
  SET silent_mode = COALESCE(p_silent, false),
      emergency_notes = COALESCE(NULLIF(left(trim(COALESCE(p_notes, '')), 500), ''), emergency_notes),
      updated_at = now()
  WHERE id = p_emergency_id AND reporter_id = auth.uid()
  RETURNING * INTO v_e;
  IF NOT FOUND THEN RAISE EXCEPTION 'emergency not found'; END IF;
  RETURN v_e;
END;
$$;

REVOKE ALL ON FUNCTION public.set_hospital_er_status(uuid, boolean, smallint),
  public.list_verified_er_hospitals(text),
  public.get_emergency_medical_id(uuid),
  public.cancel_my_emergency(uuid, text),
  public.set_emergency_silent_mode(uuid, boolean, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_hospital_er_status(uuid, boolean, smallint),
  public.list_verified_er_hospitals(text),
  public.get_emergency_medical_id(uuid),
  public.cancel_my_emergency(uuid, text),
  public.set_emergency_silent_mode(uuid, boolean, text) TO authenticated;

-- 4b. Lab specimen barcodes, rejection/recollection, critical panic flags, and internal QC logs
ALTER TABLE public.lab_order_items
  ADD COLUMN IF NOT EXISTS specimen_barcode text,
  ADD COLUMN IF NOT EXISTS sample_rejection_reason text,
  ADD COLUMN IF NOT EXISTS sample_rejected_at timestamptz;

ALTER TABLE public.lab_reports
  ADD COLUMN IF NOT EXISTS is_critical_value boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS critical_notified_at timestamptz;

CREATE TABLE IF NOT EXISTS public.lab_qc_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  laboratory_id uuid NOT NULL REFERENCES public.laboratories(id) ON DELETE CASCADE,
  instrument_name text NOT NULL,
  analyte_code text NOT NULL,
  control_level text NOT NULL CHECK (control_level IN ('level_1', 'level_2', 'level_3')),
  measured_value text NOT NULL,
  passed boolean NOT NULL DEFAULT true,
  notes text,
  logged_by uuid NOT NULL REFERENCES public.profiles(id),
  logged_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.lab_qc_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lab_qc_select ON public.lab_qc_logs;
CREATE POLICY lab_qc_select ON public.lab_qc_logs FOR SELECT USING (
  public.is_admin() OR public.laboratory_staff_role(laboratory_id, auth.uid()) IS NOT NULL
);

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
  v_doc_user uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  SELECT i.* INTO v_item FROM public.lab_order_items i WHERE i.id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lab order item not found'; END IF;

  SELECT * INTO v_ord FROM public.lab_orders WHERE id = v_item.order_id;
  IF NOT public.is_admin() AND public.laboratory_staff_role(v_ord.lab_id, auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'laboratory staff access required';
  END IF;

  UPDATE public.lab_order_items
  SET sample_rejection_reason = trim(p_reason),
      sample_rejected_at = now(),
      sample_status = 'ordered',
      specimen_barcode = COALESCE(specimen_barcode, 'RECOLL-' || UPPER(LEFT(replace(gen_random_uuid()::text, '-', ''), 6)))
  WHERE id = v_item.id
  RETURNING * INTO v_item;

  INSERT INTO public.notifications(user_id, type, title, body, data, priority)
  VALUES (
    v_ord.patient_id,
    'lab_sample_rejected',
    'Laboratory sample re-collection needed',
    left(trim(p_reason), 200),
    jsonb_build_object('order_id', v_ord.id, 'route', '/app/records'),
    'high'
  );

  IF v_ord.doctor_id IS NOT NULL THEN
    SELECT profile_id INTO v_doc_user FROM public.doctors WHERE id = v_ord.doctor_id;
    IF v_doc_user IS NOT NULL THEN
      INSERT INTO public.notifications(user_id, type, title, body, data, priority)
      VALUES (
        v_doc_user,
        'lab_sample_rejected',
        'Specimen rejected by laboratory',
        left(trim(p_reason), 200),
        jsonb_build_object('order_id', v_ord.id, 'route', '/app/doctor/patients'),
        'high'
      );
    END IF;
  END IF;

  RETURN v_item;
END;
$$;

CREATE OR REPLACE FUNCTION public.log_lab_qc(
  p_laboratory_id uuid,
  p_instrument_name text,
  p_analyte_code text,
  p_control_level text,
  p_measured_value text,
  p_passed boolean,
  p_notes text DEFAULT NULL
) RETURNS public.lab_qc_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_log public.lab_qc_logs%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
  IF NOT public.is_admin() AND public.laboratory_staff_role(p_laboratory_id, auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'laboratory staff access required';
  END IF;

  INSERT INTO public.lab_qc_logs (
    laboratory_id, instrument_name, analyte_code, control_level, measured_value, passed, notes, logged_by
  ) VALUES (
    p_laboratory_id, trim(p_instrument_name), upper(trim(p_analyte_code)), p_control_level,
    trim(p_measured_value), COALESCE(p_passed, true), NULLIF(trim(COALESCE(p_notes, '')), ''), auth.uid()
  ) RETURNING * INTO v_log;

  RETURN v_log;
END;
$$;

REVOKE ALL ON FUNCTION public.reject_lab_sample(uuid, text),
  public.log_lab_qc(uuid, text, text, text, text, boolean, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.reject_lab_sample(uuid, text),
  public.log_lab_qc(uuid, text, text, text, text, boolean, text) TO authenticated;
