-- 0048: Capture optional citizen demographics (dob, gender, city) on registration
-- Preserves 0038_auth_profile_bootstrap_idempotency.sql invariants:
--   * public signup remains citizen-only; requested professional roles are non-authoritative
--   * duplicate auth-user hook execution remains idempotent via ON CONFLICT DO NOTHING

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  requested public.app_role;
  safe_request public.app_role;
  parsed_dob date;
  parsed_gender public.gender_type;
  raw_gender text;
  parsed_city text;
begin
  begin
    requested := (new.raw_user_meta_data->>'role')::public.app_role;
  exception when others then
    requested := null;
  end;

  -- Never trust signup metadata for operational authority.
  if requested in ('admin','super_admin','emergency_responder') then
    safe_request := null;
  elsif requested is distinct from 'citizen' then
    safe_request := requested;
  else
    safe_request := null;
  end if;

  begin
    parsed_dob := nullif(trim(coalesce(new.raw_user_meta_data->>'dob', '')), '')::date;
    if parsed_dob > current_date or parsed_dob < date '1900-01-01' then
      parsed_dob := null;
    end if;
  exception when others then
    parsed_dob := null;
  end;

  raw_gender := lower(trim(coalesce(new.raw_user_meta_data->>'gender', '')));
  if raw_gender in ('male', 'female', 'other') then
    parsed_gender := raw_gender::public.gender_type;
  else
    parsed_gender := null;
  end if;

  parsed_city := nullif(left(trim(coalesce(new.raw_user_meta_data->>'city', '')), 80), '');

  insert into public.profiles (
    id, role, requested_role, full_name, phone, digital_health_id, dob, gender, city
  )
  values (
    new.id,
    'citizen',
    safe_request,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email,''), '@', 1)),
    new.phone,
    'MSH-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),
    parsed_dob,
    parsed_gender,
    parsed_city
  )
  on conflict (id) do nothing;

  return new;
end;
$$;
