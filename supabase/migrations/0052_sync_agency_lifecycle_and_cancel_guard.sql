-- ============================================================================
-- Migration 0052: Sync non-ambulance agency lifecycle, cancel guard, & resolve
-- ============================================================================
-- 1. Advance parent `emergencies.status` for fire/police (non-ambulance)
--    incidents when an agency acknowledges ('dispatched') or moves on_scene
--    ('on_scene'). Never mutate accident/other parent status so ambulance
--    dispatch remains unblocked.
-- 2. Block `cancel_my_emergency` once any agency dispatch has been committed
--    (acknowledged/en_route/on_scene/completed).
-- 3. Allow `resolve_non_ambulance_emergency` from active/dispatched/on_scene
--    once the primary agency (fire/police) is completed and no other agency
--    dispatch remains in flight.

create or replace function public.acknowledge_emergency_agency_dispatch(
  p_dispatch_id uuid
) returns public.emergency_agency_dispatches
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.emergency_agency_dispatches;
  a public.emergency_agencies;
  v_e public.emergencies;
begin
  if public.current_role() <> 'emergency_responder' then
    raise exception 'Responder access required';
  end if;

  select ed.* into d
  from public.emergency_agency_dispatches ed
  where ed.id = p_dispatch_id
  for update;
  if not found then raise exception 'Dispatch not found'; end if;

  if not exists (
    select 1 from public.emergency_agency_members m
    where m.agency_id = d.agency_id and m.user_id = auth.uid() and m.is_active
  ) then
    raise exception 'You are not an active member of this response agency';
  end if;

  if d.status <> 'offered' then raise exception 'Dispatch is no longer available'; end if;
  if d.expires_at <= now() then raise exception 'Dispatch offer has expired'; end if;

  select * into a from public.emergency_agencies where id = d.agency_id;
  if not found or not a.is_active or a.verification <> 'verified' then
    raise exception 'Agency is no longer active';
  end if;

  update public.emergency_agency_dispatches
  set status = 'acknowledged',
      assigned_member_id = auth.uid(),
      responded_at = now()
  where id = d.id
  returning * into d;

  select * into v_e from public.emergencies where id = d.emergency_id for update;
  if found
     and v_e.type in ('fire', 'police')
     and v_e.assigned_ambulance_id is null
     and v_e.status = 'active' then
    update public.emergencies
    set status = 'dispatched',
        updated_at = now(),
        log = coalesce(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'at', now(),
          'event', 'status_dispatched',
          'by', auth.uid(),
          'agency_id', d.agency_id
        ))
    where id = v_e.id;
  end if;

  insert into public.notifications(user_id, type, title, body, data, priority)
  select e.reporter_id, 'emergency_agency_acknowledged',
    initcap(a.agency_type::text) || ' response acknowledged',
    'An emergency response agency has acknowledged the incident.',
    jsonb_build_object('emergency_id', e.id, 'agency_type', a.agency_type, 'dispatch_id', d.id),
    'critical'
  from public.emergencies e
  where e.id = d.emergency_id;

  return d;
end;
$$;

revoke all on function public.acknowledge_emergency_agency_dispatch(uuid) from public, anon;
grant execute on function public.acknowledge_emergency_agency_dispatch(uuid) to authenticated;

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
  v_e public.emergencies;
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

  if public.current_role() = 'emergency_responder'
     and p_status in ('en_route', 'on_scene', 'completed') then
    select * into v_e from public.emergencies where id = d.emergency_id for update;
    if found
       and v_e.type in ('fire', 'police')
       and v_e.assigned_ambulance_id is null then
      if p_status = 'en_route' and v_e.status = 'active' then
        update public.emergencies
        set status = 'dispatched',
            updated_at = now(),
            log = coalesce(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
              'at', now(),
              'event', 'status_dispatched',
              'by', auth.uid(),
              'agency_id', d.agency_id
            ))
        where id = v_e.id;
      elsif p_status in ('on_scene', 'completed') and v_e.status in ('active', 'dispatched') then
        update public.emergencies
        set status = 'on_scene',
            updated_at = now(),
            log = coalesce(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
              'at', now(),
              'event', 'status_on_scene',
              'by', auth.uid(),
              'agency_id', d.agency_id
            ))
        where id = v_e.id;
      end if;
    end if;
  end if;

  return d;
end;
$$;

revoke all on function public.update_emergency_agency_dispatch(uuid, public.emergency_agency_dispatch_status, text) from public, anon;
grant execute on function public.update_emergency_agency_dispatch(uuid, public.emergency_agency_dispatch_status, text) to authenticated;

create or replace function public.cancel_my_emergency(
  p_emergency_id uuid,
  p_reason text default null
) returns public.emergencies
language plpgsql
security definer
set search_path = public
as $$
declare
  v_e public.emergencies%rowtype;
  v_amb_id uuid;
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;

  select * into v_e
  from public.emergencies
  where id = p_emergency_id and reporter_id = auth.uid()
  for update;

  if not found then raise exception 'emergency not found'; end if;

  if v_e.status <> 'active' or exists (
    select 1 from public.emergency_agency_dispatches ad
    where ad.emergency_id = v_e.id
      and ad.status in ('acknowledged', 'en_route', 'on_scene', 'completed')
  ) then
    raise exception 'Cannot cancel once a responder unit has been dispatched; contact operator';
  end if;

  for v_amb_id in
    update public.emergency_dispatches
    set status = 'cancelled', responded_at = coalesce(responded_at, now())
    where emergency_id = v_e.id and status = 'offered'
    returning ambulance_id
  loop
    update public.ambulances set status = 'available', updated_at = now()
    where id = v_amb_id and status = 'dispatched';
  end loop;

  update public.emergencies
  set status = 'cancelled',
      updated_at = now(),
      log = coalesce(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(),
        'event', 'reporter_cancelled',
        'reason', p_reason,
        'by', auth.uid()
      ))
  where id = v_e.id
  returning * into v_e;

  return v_e;
end;
$$;

revoke all on function public.cancel_my_emergency(uuid, text) from public, anon;
grant execute on function public.cancel_my_emergency(uuid, text) to authenticated;

create or replace function public.resolve_non_ambulance_emergency(
  p_emergency_id uuid
) returns public.emergencies
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.emergencies;
  op_city text;
  v_primary_type public.emergency_agency_type;
  result public.emergencies;
begin
  if public.current_role() not in ('emergency_operator', 'admin', 'super_admin') then
    raise exception 'Unauthorized emergency resolution access';
  end if;

  select * into e from public.emergencies where id = p_emergency_id for update;
  if not found then raise exception 'Emergency not found'; end if;

  if public.current_role() = 'emergency_operator' then
    select city into op_city from public.profiles where id = auth.uid();
    if op_city is not null and e.city is not null and lower(trim(op_city)) <> lower(trim(e.city)) then
      raise exception 'Emergency is outside your dispatch region';
    end if;
  end if;

  if e.status not in ('active', 'dispatched', 'on_scene') or e.assigned_ambulance_id is not null then
    raise exception 'Incident is using the ambulance lifecycle or is no longer active';
  end if;

  if e.type not in ('fire', 'police') then
    raise exception 'Use the standard emergency lifecycle for this incident type';
  end if;

  v_primary_type := e.type::public.emergency_agency_type;

  if not exists (
    select 1
    from public.emergency_agency_dispatches d
    join public.emergency_agencies a on a.id = d.agency_id
    where d.emergency_id = e.id
      and a.agency_type = v_primary_type
      and d.status = 'completed'
  ) then
    raise exception 'Required % response is not completed', v_primary_type;
  end if;

  if exists (
    select 1
    from public.emergency_agency_dispatches d
    where d.emergency_id = e.id
      and d.status in ('offered', 'acknowledged', 'en_route', 'on_scene')
  ) then
    raise exception 'All active agency dispatches must finish or be cancelled before resolving';
  end if;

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
