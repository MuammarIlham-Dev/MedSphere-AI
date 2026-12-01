-- Seed 100 eligible citizen dummy blood donors across all 8 blood groups
-- Prerequisite: apply supabase/migrations/0049_blood_donor_eligibility_privacy.sql first.
-- Safe & idempotent: can be run directly in Supabase SQL Editor or via psql.

DO $$
DECLARE
  v_groups public.blood_group[] := ARRAY['O+', 'A+', 'B+', 'O-', 'A-', 'B-', 'AB+', 'AB-']::public.blood_group[];
  v_first_names text[] := ARRAY[
    'Arif', 'Nusrat', 'Tariq', 'Samira', 'Faisal',
    'Ayesha', 'Hasan', 'Sonia', 'Kamrul', 'Faria',
    'Mahmud', 'Nadia', 'Tanvir', 'Farhana', 'Jubayer',
    'Tania', 'Zahid', 'Ruma', 'Mehedi', 'Maliha'
  ];
  v_last_names text[] := ARRAY[
    'Rahman', 'Islam', 'Chowdhury', 'Hossain', 'Ahmed',
    'Khan', 'Haque', 'Sarker', 'Sikder', 'Akter'
  ];
  v_cities text[];
  v_city_count int;
  v_idx int;
  v_city text;
  v_base_lat double precision;
  v_base_lng double precision;
  v_lat double precision;
  v_lng double precision;
  v_blood_group public.blood_group;
  v_city_round int;
  v_user_id uuid;
  v_email text;
  v_phone text;
  v_full_name text;
  v_gender public.gender_type;
  v_dob date;
  v_last_donation_at date;
  v_donation_count int;
  v_share_name boolean;
  v_share_phone boolean;
BEGIN
  -- Ensure pgcrypto (gen_salt/crypt) resolves whether installed in public or extensions schema.
  PERFORM set_config('search_path', 'public, extensions, auth, pg_temp', true);

  -- Seed all 100 eligible donors in Rajshahi.
  v_cities := ARRAY['Rajshahi'];
  v_city_count := array_length(v_cities, 1);

  FOR v_idx IN 1..100 LOOP
    v_city := v_cities[((v_idx - 1) % v_city_count) + 1];
    v_city_round := (v_idx - 1) / v_city_count;
    v_blood_group := v_groups[(v_city_round % 8) + 1];

    SELECT h.lat, h.lng
      INTO v_base_lat, v_base_lng
    FROM public.hospitals h
    WHERE lower(trim(h.city)) = lower(trim(v_city))
      AND h.lat IS NOT NULL
      AND h.lng IS NOT NULL
    LIMIT 1;

    v_base_lat := COALESCE(v_base_lat, 24.3745);
    v_base_lng := COALESCE(v_base_lng, 88.6042);
    v_lat := v_base_lat + (((v_idx % 15) - 7) * 0.004);
    v_lng := v_base_lng + ((((v_idx * 3) % 15) - 7) * 0.004);

    v_email := 'dummy.donor.' || lpad(v_idx::text, 3, '0') || '@medsphere.test.com';
    v_phone := '+8801199' || lpad(v_idx::text, 6, '0');
    v_full_name := v_first_names[((v_idx - 1) % array_length(v_first_names, 1)) + 1]
      || ' '
      || v_last_names[(((v_idx - 1) / 2) % array_length(v_last_names, 1)) + 1];
    v_gender := CASE WHEN (v_idx % 2) = 1 THEN 'male'::public.gender_type ELSE 'female'::public.gender_type END;
    v_dob := (date '1986-01-01' + ((v_idx * 97) % 6000))::date;

    -- All 100 donors are eligible now: ~1/3 first-time donors (NULL), ~2/3 donated 5-11 months ago.
    v_last_donation_at := CASE
      WHEN (v_idx % 3) = 0 THEN NULL
      ELSE (current_date - interval '5 months' - (((v_idx * 7) % 180) || ' days')::interval)::date
    END;
    v_donation_count := CASE WHEN v_last_donation_at IS NULL THEN 0 ELSE ((v_idx % 5) + 1) END;

    -- Exercise all 4 citizen privacy combinations (both shown, name-only, phone-only, anonymous).
    v_share_name := (v_idx % 5) IN (1, 2, 3);
    v_share_phone := (v_idx % 5) IN (1, 2, 4);

    SELECT u.id INTO v_user_id
    FROM auth.users u
    WHERE u.email = v_email
    LIMIT 1;

    IF v_user_id IS NULL THEN
      v_user_id := gen_random_uuid();

      INSERT INTO auth.users (
        id,
        instance_id,
        aud,
        role,
        email,
        encrypted_password,
        email_confirmed_at,
        raw_app_meta_data,
        raw_user_meta_data,
        created_at,
        updated_at,
        is_super_admin
      )
      VALUES (
        v_user_id,
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        v_email,
        crypt(gen_random_uuid()::text, gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object(
          'role', 'citizen',
          'full_name', v_full_name,
          'dob', v_dob::text,
          'gender', v_gender::text,
          'city', v_city
        ),
        now(),
        now(),
        false
      );
    END IF;

    INSERT INTO public.profiles (
      id,
      role,
      full_name,
      phone,
      dob,
      gender,
      blood_group,
      digital_health_id,
      city,
      country,
      lat,
      lng,
      onboarding_completed,
      created_at,
      updated_at
    )
    VALUES (
      v_user_id,
      'citizen',
      v_full_name,
      v_phone,
      v_dob,
      v_gender,
      v_blood_group,
      'MSH-DON-' || lpad(v_idx::text, 6, '0'),
      v_city,
      'BD',
      v_lat,
      v_lng,
      true,
      now(),
      now()
    )
    ON CONFLICT (id) DO UPDATE SET
      role = 'citizen',
      full_name = EXCLUDED.full_name,
      phone = EXCLUDED.phone,
      dob = EXCLUDED.dob,
      gender = EXCLUDED.gender,
      blood_group = EXCLUDED.blood_group,
      city = EXCLUDED.city,
      lat = EXCLUDED.lat,
      lng = EXCLUDED.lng,
      onboarding_completed = true,
      updated_at = now();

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
      v_user_id,
      v_blood_group,
      v_last_donation_at,
      v_donation_count,
      true,
      true,
      v_share_name,
      v_share_phone,
      false
    )
    ON CONFLICT (profile_id) DO UPDATE SET
      blood_group = EXCLUDED.blood_group,
      last_donation_at = EXCLUDED.last_donation_at,
      donation_count = EXCLUDED.donation_count,
      is_eligible = true,
      is_available = true,
      share_name_with_hospitals = EXCLUDED.share_name_with_hospitals,
      share_phone_with_hospitals = EXCLUDED.share_phone_with_hospitals;
  END LOOP;
END $$;

SELECT p.city, d.blood_group, count(*) AS eligible_donors
FROM public.blood_donors d
JOIN public.profiles p ON p.id = d.profile_id
WHERE p.phone LIKE '+8801199%'
GROUP BY p.city, d.blood_group
ORDER BY p.city, d.blood_group;
