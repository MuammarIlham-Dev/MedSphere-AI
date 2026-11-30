-- Fix RLS infinite recursion between public.doctors (doctors_read) and
-- public.doctor_credentials (doctor_credentials_read), and fix the
-- unqualified `id` reference in 0020 (`c.doctor_id = id` -> `p_doctor_id`).
CREATE OR REPLACE FUNCTION public.has_valid_doctor_license(p_doctor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.doctor_credentials c
    WHERE c.doctor_id = p_doctor_id
      AND c.credential_type = 'medical_license'
      AND c.status = 'accepted'
      AND (c.expires_at IS NULL OR c.expires_at >= current_date)
  );
$$;

REVOKE ALL ON FUNCTION public.has_valid_doctor_license(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.has_valid_doctor_license(uuid) TO anon, authenticated;

DROP POLICY IF EXISTS doctors_read ON public.doctors;
CREATE POLICY doctors_read ON public.doctors
  FOR SELECT USING (
    (
      verification = 'verified'
      AND (
        (verification_due_at IS NOT NULL AND verification_due_at > now())
        OR public.has_valid_doctor_license(id)
      )
    )
    OR profile_id = auth.uid()
    OR public.is_admin()
  );
