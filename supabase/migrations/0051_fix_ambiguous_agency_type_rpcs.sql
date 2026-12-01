-- ============================================================================
-- Migration 0051: Fix ambiguous agency_type variable/column references (42702)
-- ============================================================================
-- Renames local PL/pgSQL loop variable `agency_type` -> `v_agency_type` in
-- dispatch_required_emergency_agencies and resolve_non_ambulance_emergency so
-- SQL predicates against emergency_agencies.agency_type are unambiguous.

create or replace function public.dispatch_required_emergency_agencies(
  p_emergency_id uuid
) returns setof public.emergency_agency_dispatches
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.emergencies;
  caller_city text;
  v_agency_type public.emergency_agency_type;
  candidate public.emergency_agencies;
  distance numeric(8,2);
  result public.emergency_agency_dispatches;
begin
  if public.current_role() not in ('emergency_operator', 'admin', 'super_admin') then
    raise exception 'Unauthorized emergency agency dispatch access';
  end if;

  select * into e from public.emergencies where id = p_emergency_id for update;
  if not found then raise exception 'Emergency not found'; end if;

  select city into caller_city from public.profiles where id = auth.uid();
  if public.current_role() = 'emergency_operator'
     and caller_city is not null
     and e.city is not null
     and lower(trim(caller_city)) <> lower(trim(e.city)) then
    raise exception 'Emergency is outside your dispatch region';
  end if;

  if e.status not in ('active', 'dispatched', 'on_scene', 'transporting') then
    raise exception 'Emergency is no longer operational';
  end if;

  foreach v_agency_type in array public.required_emergency_agency_types(e.type) loop
    select a.* into candidate
    from public.emergency_agencies a
    where a.agency_type = v_agency_type
      and a.verification = 'verified'
      and a.is_active
      and (
        nullif(trim(coalesce(e.city, '')), '') is null
        or nullif(trim(coalesce(a.city, '')), '') is null
        or lower(trim(a.city)) = lower(trim(e.city))
      )
      and not exists (
        select 1 from public.emergency_agency_dispatches d
        where d.emergency_id = e.id
          and d.agency_id = a.id
          and d.status in ('offered', 'acknowledged', 'en_route', 'on_scene', 'completed')
      )
    order by
      case
        when nullif(trim(coalesce(e.city, '')), '') is not null
         and nullif(trim(coalesce(a.city, '')), '') is not null
         and lower(trim(a.city)) = lower(trim(e.city)) then 0
        else 1
      end,
      case when a.lat is null or a.lng is null then 1 else 0 end,
      case when a.lat is null or a.lng is null then null else
        6371.0 * 2.0 * asin(sqrt(
          power(sin(radians((a.lat - e.lat) / 2.0)), 2)
          + cos(radians(e.lat)) * cos(radians(a.lat))
          * power(sin(radians((a.lng - e.lng) / 2.0)), 2)
        )) end asc
    for update skip locked
    limit 1;

    if candidate.id is null then
      insert into public.notifications(user_id, type, title, body, data, priority)
      select m.user_id, 'emergency_dispatch_gap', 'No agency available',
        initcap(v_agency_type::text) || ' response is required but no verified active agency is currently available in this region.',
        jsonb_build_object('emergency_id', e.id, 'agency_type', v_agency_type), 'critical'
      from public.emergency_agency_members m
      join public.emergency_agencies a on a.id = m.agency_id
      where a.agency_type = v_agency_type and m.is_active
      on conflict do nothing;
      continue;
    end if;

    if candidate.lat is not null and candidate.lng is not null then
      distance := (6371.0 * 2.0 * asin(sqrt(
        power(sin(radians((candidate.lat - e.lat) / 2.0)), 2)
        + cos(radians(e.lat)) * cos(radians(candidate.lat))
        * power(sin(radians((candidate.lng - e.lng) / 2.0)), 2)
      )))::numeric(8,2);
    else
      distance := null;
    end if;

    insert into public.emergency_agency_dispatches(
      emergency_id, agency_id, requested_by, status, priority, distance_km, expires_at
    ) values (
      e.id, candidate.id, auth.uid(), 'offered',
      case when e.type in ('fire', 'police', 'accident') then 'critical'::public.notification_priority else 'high'::public.notification_priority end,
      distance, now() + interval '45 seconds'
    ) returning * into result;

    insert into public.notifications(user_id, type, title, body, data, priority)
    select m.user_id, 'emergency_agency_dispatch', 'Emergency response requested',
      'A ' || initcap(e.type) || ' emergency requires your agency response.',
      jsonb_build_object('emergency_id', e.id, 'dispatch_id', result.id, 'agency_id', candidate.id, 'agency_type', candidate.agency_type),
      result.priority
    from public.emergency_agency_members m
    where m.agency_id = candidate.id and m.is_active;

    insert into public.audit_logs(actor_id, action, table_name, record_id, new_data)
    values (
      auth.uid(), 'emergency_agency_dispatch.offered', 'emergency_agency_dispatches', result.id::text,
      jsonb_build_object('emergency_id', e.id, 'agency_id', candidate.id, 'agency_type', candidate.agency_type, 'distance_km', distance)
    );

    return next result;
  end loop;
end;
$$;

revoke all on function public.dispatch_required_emergency_agencies(uuid) from public, anon;
grant execute on function public.dispatch_required_emergency_agencies(uuid) to authenticated;

create or replace function public.resolve_non_ambulance_emergency(
  p_emergency_id uuid
) returns public.emergencies
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.emergencies;
  v_agency_type public.emergency_agency_type;
  result public.emergencies;
begin
  if public.current_role() not in ('emergency_operator', 'admin', 'super_admin') then
    raise exception 'Unauthorized emergency resolution access';
  end if;

  select * into e from public.emergencies where id = p_emergency_id for update;
  if not found then raise exception 'Emergency not found'; end if;

  if e.status <> 'active' or e.assigned_ambulance_id is not null then
    raise exception 'Incident is using the ambulance lifecycle or is no longer active';
  end if;

  if e.type not in ('fire', 'police') then
    raise exception 'Use the standard emergency lifecycle for this incident type';
  end if;

  foreach v_agency_type in array public.required_emergency_agency_types(e.type) loop
    if not exists (
      select 1
      from public.emergency_agency_dispatches d
      join public.emergency_agencies a on a.id = d.agency_id
      where d.emergency_id = e.id
        and a.agency_type = v_agency_type
        and d.status = 'completed'
    ) then
      raise exception 'Required % response is not completed', v_agency_type;
    end if;
  end loop;

  update public.emergencies
  set status = 'resolved',
      resolved_at = now(),
      updated_at = now(),
      log = coalesce(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'event', 'status_resolved', 'by', auth.uid()
      ))
  where id = e.id
  returning * into result;

  return result;
end;
$$;

revoke all on function public.resolve_non_ambulance_emergency(uuid) from public, anon;
grant execute on function public.resolve_non_ambulance_emergency(uuid) to authenticated;
