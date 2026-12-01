-- ============================================================================
-- Migration 0050: Normalize city comparisons in multi-agency & operator RPCs
-- ============================================================================
-- Fixes case/whitespace-sensitive city checks in 0033/0035 agency dispatch RPCs
-- so agencies (e.g. "Rajshahi Police") are not silently skipped when citizen or
-- operator city casing/whitespace differs, and allows National (null city)
-- agencies as fallback after exact-city matches.

create or replace function public.get_emergency_operator_dispatch(
  p_emergency_id uuid
) returns public.emergency_dispatches
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r app_role;
  operator_city text;
  e public.emergencies;
  result public.emergency_dispatches;
begin
  r := public.current_role();
  if r not in ('emergency_operator', 'admin', 'super_admin') then
    raise exception 'Unauthorized emergency dispatch access';
  end if;

  select * into e from public.emergencies where id = p_emergency_id;
  if not found then raise exception 'Emergency not found'; end if;

  select city into operator_city from public.profiles where id = auth.uid();
  if r = 'emergency_operator'
     and operator_city is not null
     and e.city is not null
     and lower(trim(operator_city)) <> lower(trim(e.city)) then
    raise exception 'Emergency is outside your dispatch region';
  end if;

  select d.* into result
  from public.emergency_dispatches d
  where d.emergency_id = e.id
    and d.status in ('offered', 'accepted')
  order by d.offered_at desc
  limit 1;

  return result;
end;
$$;

revoke all on function public.get_emergency_operator_dispatch(uuid) from public, anon;
grant execute on function public.get_emergency_operator_dispatch(uuid) to authenticated;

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
  agency_type public.emergency_agency_type;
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

  foreach agency_type in array public.required_emergency_agency_types(e.type) loop
    select a.* into candidate
    from public.emergency_agencies a
    where a.agency_type = agency_type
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
        initcap(agency_type::text) || ' response is required but no verified active agency is currently available in this region.',
        jsonb_build_object('emergency_id', e.id, 'agency_type', agency_type), 'critical'
      from public.emergency_agency_members m
      join public.emergency_agencies a on a.id = m.agency_id
      where a.agency_type = agency_type and m.is_active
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

create or replace function public.get_emergency_agency_dispatches(
  p_emergency_id uuid
) returns table (
  dispatch_id uuid,
  emergency_id uuid,
  agency_id uuid,
  agency_name text,
  agency_type public.emergency_agency_type,
  status public.emergency_agency_dispatch_status,
  priority public.notification_priority,
  distance_km numeric,
  requested_at timestamptz,
  expires_at timestamptz,
  responded_at timestamptz,
  assigned_member_id uuid
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  e public.emergencies;
  c text;
begin
  if public.current_role() not in ('emergency_operator', 'admin', 'super_admin') then
    raise exception 'Unauthorized emergency agency dispatch access';
  end if;

  select * into e from public.emergencies where id = p_emergency_id;
  if not found then raise exception 'Emergency not found'; end if;
  select city into c from public.profiles where id = auth.uid();

  if public.current_role() = 'emergency_operator'
     and c is not null
     and e.city is not null
     and lower(trim(c)) <> lower(trim(e.city)) then
    raise exception 'Emergency is outside your dispatch region';
  end if;

  return query
    select d.id, d.emergency_id, d.agency_id, a.name, a.agency_type, d.status,
           d.priority, d.distance_km, d.requested_at, d.expires_at, d.responded_at, d.assigned_member_id
    from public.emergency_agency_dispatches d
    join public.emergency_agencies a on a.id = d.agency_id
    where d.emergency_id = e.id
    order by d.requested_at asc;
end;
$$;

revoke all on function public.get_emergency_agency_dispatches(uuid) from public, anon;
grant execute on function public.get_emergency_agency_dispatches(uuid) to authenticated;

create or replace function public.escalate_expired_emergency_agency_dispatches(
  p_emergency_id uuid
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  expired public.emergency_agency_dispatches;
  e public.emergencies;
  next_agency public.emergency_agencies;
  count_escalated int := 0;
  distance numeric(8,2);
begin
  if public.current_role() not in ('emergency_operator', 'admin', 'super_admin')
     and coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'Unauthorized emergency escalation access';
  end if;

  select * into e from public.emergencies where id = p_emergency_id for update;
  if not found then raise exception 'Emergency not found'; end if;

  for expired in
    select d.* from public.emergency_agency_dispatches d
    where d.emergency_id = e.id and d.status = 'offered' and d.expires_at <= now()
    for update skip locked
  loop
    update public.emergency_agency_dispatches
    set status = 'timed_out', responded_at = coalesce(responded_at, now())
    where id = expired.id;

    select a.* into next_agency
    from public.emergency_agencies a
    where a.agency_type = (select agency_type from public.emergency_agencies where id = expired.agency_id)
      and a.verification = 'verified'
      and a.is_active
      and (
        nullif(trim(coalesce(e.city, '')), '') is null
        or nullif(trim(coalesce(a.city, '')), '') is null
        or lower(trim(a.city)) = lower(trim(e.city))
      )
      and not exists (
        select 1 from public.emergency_agency_dispatches x
        where x.emergency_id = e.id and x.agency_id = a.id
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

    insert into public.audit_logs(actor_id, action, table_name, record_id, new_data)
    values (
      coalesce(auth.uid(), expired.requested_by),
      'emergency_agency_dispatch.timed_out',
      'emergency_agency_dispatches',
      expired.id::text,
      jsonb_build_object('emergency_id', e.id, 'agency_id', expired.agency_id, 'escalated_by', auth.uid())
    );

    if next_agency.id is not null then
      if next_agency.lat is not null and next_agency.lng is not null then
        distance := (6371.0 * 2.0 * asin(sqrt(
          power(sin(radians((next_agency.lat - e.lat) / 2.0)), 2)
          + cos(radians(e.lat)) * cos(radians(next_agency.lat))
          * power(sin(radians((next_agency.lng - e.lng) / 2.0)), 2)
        )))::numeric(8,2);
      else
        distance := null;
      end if;

      insert into public.emergency_agency_dispatches(
        emergency_id, agency_id, requested_by, status, priority, distance_km, expires_at
      ) values (
        e.id, next_agency.id, coalesce(auth.uid(), expired.requested_by), 'offered',
        expired.priority, distance, now() + interval '45 seconds'
      ) returning * into expired;

      insert into public.notifications(user_id, type, title, body, data, priority)
      select m.user_id, 'emergency_agency_dispatch', 'Escalated emergency response',
        'The previous response window expired. Your agency is now the next response target.',
        jsonb_build_object('emergency_id', e.id, 'dispatch_id', expired.id, 'agency_id', next_agency.id, 'agency_type', next_agency.agency_type),
        'critical'
      from public.emergency_agency_members m
      where m.agency_id = next_agency.id and m.is_active;

      count_escalated := count_escalated + 1;
    end if;
  end loop;

  return count_escalated;
end;
$$;

revoke all on function public.escalate_expired_emergency_agency_dispatches(uuid) from public, anon;
grant execute on function public.escalate_expired_emergency_agency_dispatches(uuid) to authenticated;
grant execute on function public.escalate_expired_emergency_agency_dispatches(uuid) to service_role;

create or replace function public.update_emergency_agency_dispatch(
  p_dispatch_id uuid,
  p_status public.emergency_agency_dispatch_status,
  p_notes text default null
) returns public.emergency_agency_dispatches
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.emergency_agency_dispatches;
  op_city text;
begin
  select * into d from public.emergency_agency_dispatches where id = p_dispatch_id for update;
  if not found then raise exception 'Dispatch not found'; end if;

  if public.current_role() = 'emergency_responder' then
    if d.assigned_member_id <> auth.uid() then
      raise exception 'Only the assigned responder can update this dispatch';
    end if;
    if not (
      (d.status = 'acknowledged' and p_status = 'en_route')
      or (d.status = 'en_route' and p_status = 'on_scene')
      or (d.status = 'on_scene' and p_status = 'completed')
    ) then
      raise exception 'Invalid responder dispatch transition';
    end if;
  elsif public.current_role() in ('emergency_operator', 'admin', 'super_admin') then
    if p_status <> 'cancelled' then
      raise exception 'Operators may only cancel agency dispatches';
    end if;
    if public.current_role() = 'emergency_operator' then
      select city into op_city from public.profiles where id = auth.uid();
      if op_city is not null and exists (
        select 1 from public.emergencies e
        where e.id = d.emergency_id
          and e.city is not null
          and lower(trim(e.city)) <> lower(trim(op_city))
      ) then
        raise exception 'Emergency is outside your dispatch region';
      end if;
    end if;
    if d.status not in ('offered', 'acknowledged', 'en_route', 'on_scene') then
      raise exception 'Dispatch is not active';
    end if;
  else
    raise exception 'Unauthorized agency dispatch status change';
  end if;

  update public.emergency_agency_dispatches
  set status = p_status,
      notes = coalesce(nullif(trim(p_notes), ''), notes),
      completed_at = case when p_status = 'completed' then now() else completed_at end
  where id = d.id
  returning * into d;

  return d;
end;
$$;

revoke all on function public.update_emergency_agency_dispatch(uuid, public.emergency_agency_dispatch_status, text) from public, anon;
grant execute on function public.update_emergency_agency_dispatch(uuid, public.emergency_agency_dispatch_status, text) to authenticated;
