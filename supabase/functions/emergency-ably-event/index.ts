// Deploy: supabase functions deploy emergency-ably-event
// Secret: supabase secrets set ABLY_API_KEY=keyId:keySecret
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import Ably from 'npm:ably';
import { handleOptions, jsonResponse, textResponse } from '../_shared/cors.ts';
import { normalizeCitySlug, sosOperatorChannel } from '../_shared/channels.ts';

const ALLOWED = new Set([
  'sos_created',
  'dispatch_offered',
  'dispatch_accepted',
  'dispatch_declined',
  'dispatch_cancelled',
  'status_changed',
  'agency_dispatches_changed',
  'agency_dispatch_acknowledged',
  'agency_dispatch_declined',
  'agency_dispatch_status_changed',
  'agency_dispatch_timed_out',
  'agency_dispatch_cancelled',
]);

interface EventRequestBody {
  action?: unknown;
  emergencyId?: unknown;
  dispatchId?: unknown;
}

interface AgencyDispatchRow {
  id: string;
  emergency_id: string;
  agency_id: string;
  assigned_member_id: string | null;
  status: string;
}

interface AgencyRow {
  id: string;
  name: string;
  agency_type: string;
  city: string | null;
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== 'POST') return textResponse(req, 'method not allowed', 405);

  const jwt = req.headers.get('Authorization')?.replace('Bearer ', '');
  if (!jwt) return textResponse(req, 'unauthorized', 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const ablyKey = Deno.env.get('ABLY_API_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !ablyKey) {
    return textResponse(req, 'realtime service is not configured', 503);
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data: { user }, error: authError } = await authClient.auth.getUser();
  if (authError || !user) return textResponse(req, 'unauthorized', 401);

  let body: EventRequestBody | null = null;
  try {
    body = (await req.json()) as EventRequestBody;
  } catch {
    return textResponse(req, 'invalid json', 400);
  }

  const action = typeof body?.action === 'string' ? body.action : '';
  const emergencyId = typeof body?.emergencyId === 'string' ? body.emergencyId : '';
  const dispatchId = body?.dispatchId;

  if (!ALLOWED.has(action) || !emergencyId) {
    return textResponse(req, 'invalid event', 400);
  }
  if (dispatchId !== undefined && dispatchId !== null && typeof dispatchId !== 'string') {
    return textResponse(req, 'invalid dispatch', 400);
  }

  const service = createClient(supabaseUrl, serviceRoleKey);

  const { data: emergency } = await service
    .from('emergencies')
    .select('id,reporter_id,type,status,city,assigned_ambulance_id,assigned_hospital_id')
    .eq('id', emergencyId)
    .single();

  if (!emergency) return textResponse(req, 'not found', 404);

  const { data: profile } = await service
    .from('profiles')
    .select('role,city')
    .eq('id', user.id)
    .single();

  const role = profile?.role ?? 'citizen';
  let allowed = false;

  if (['admin', 'super_admin'].includes(role)) {
    allowed = true;
  } else if (role === 'citizen' || role === 'doctor') {
    allowed = emergency.reporter_id === user.id && ['sos_created', 'status_changed'].includes(action);
  } else if (role === 'emergency_operator') {
    allowed =
      ['dispatch_offered', 'dispatch_cancelled', 'status_changed', 'agency_dispatches_changed', 'agency_dispatch_cancelled'].includes(
        action,
      ) && (!profile?.city || !emergency.city || normalizeCitySlug(profile.city) === normalizeCitySlug(emergency.city));
  } else if (role === 'ambulance_driver') {
    const { data: dispatch } = await service
      .from('emergency_dispatches')
      .select('driver_id,ambulance_id,status')
      .eq('emergency_id', emergency.id)
      .order('offered_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: ownAmbulance } = dispatch?.ambulance_id
      ? await service
          .from('ambulances')
          .select('id')
          .eq('driver_id', user.id)
          .eq('id', dispatch.ambulance_id)
          .maybeSingle()
      : { data: null };

    allowed =
      Boolean(ownAmbulance) &&
      Boolean(dispatch) &&
      dispatch?.driver_id === user.id &&
      (action === 'dispatch_accepted' || action === 'dispatch_declined' || action === 'status_changed');
  } else if (role === 'hospital' && emergency.assigned_hospital_id) {
    const { data: hospital } = await service
      .from('hospitals')
      .select('id')
      .eq('id', emergency.assigned_hospital_id)
      .eq('owner_id', user.id)
      .maybeSingle();
    allowed = Boolean(hospital) && action === 'status_changed';
  }

  let agencyDispatch: AgencyDispatchRow | null = null;
  let agency: AgencyRow | null = null;

  if (action.startsWith('agency_dispatch_') && action !== 'agency_dispatches_changed') {
    if (!dispatchId) return textResponse(req, 'dispatch id required', 400);

    const { data: dispatch } = await service
      .from('emergency_agency_dispatches')
      .select('id,emergency_id,agency_id,assigned_member_id,status')
      .eq('id', dispatchId)
      .eq('emergency_id', emergency.id)
      .maybeSingle();
    agencyDispatch = (dispatch as AgencyDispatchRow | null) ?? null;

    if (!agencyDispatch) return textResponse(req, 'dispatch not found', 404);

    const { data: agencyRow } = await service
      .from('emergency_agencies')
      .select('id,name,agency_type,city')
      .eq('id', agencyDispatch.agency_id)
      .maybeSingle();
    agency = (agencyRow as AgencyRow | null) ?? null;

    if (role === 'emergency_responder') {
      const { data: membership } = await service
        .from('emergency_agency_members')
        .select('agency_id,is_active')
        .eq('agency_id', agencyDispatch.agency_id)
        .eq('user_id', user.id)
        .eq('is_active', true)
        .maybeSingle();

      allowed =
        Boolean(membership) &&
        ((action === 'agency_dispatch_acknowledged' &&
          agencyDispatch.status === 'acknowledged' &&
          agencyDispatch.assigned_member_id === user.id) ||
          (action === 'agency_dispatch_declined' &&
            agencyDispatch.status === 'declined' &&
            agencyDispatch.assigned_member_id === null) ||
          (action === 'agency_dispatch_status_changed' &&
            agencyDispatch.assigned_member_id === user.id &&
            ['en_route', 'on_scene', 'completed'].includes(agencyDispatch.status)));
    } else if (['emergency_operator', 'admin', 'super_admin'].includes(role)) {
      allowed =
        action !== 'agency_dispatch_acknowledged' &&
        (!profile?.city || !emergency.city || normalizeCitySlug(profile.city) === normalizeCitySlug(emergency.city));
    }
  }

  if (!allowed) return textResponse(req, 'forbidden', 403);

  const payload = {
    emergencyId: emergency.id,
    action,
    status: emergency.status,
    ambulanceId: emergency.assigned_ambulance_id,
    hospitalId: emergency.assigned_hospital_id,
    dispatchId: dispatchId ?? null,
    agencyId: agencyDispatch?.agency_id ?? null,
    agencyType: agency?.agency_type ?? null,
    agencyStatus: agencyDispatch?.status ?? null,
    at: new Date().toISOString(),
  };

  const rest = new Ably.Rest(ablyKey);

  const operatorChannel = sosOperatorChannel(emergency.city);
  await rest.channels.get(operatorChannel).publish('emergency:update', payload);
  await rest.channels.get(`sos:emergency:${emergency.id}`).publish('emergency:update', payload);

  const dispatchAmbulanceIds = new Set<string>();
  if (emergency.assigned_ambulance_id) {
    dispatchAmbulanceIds.add(emergency.assigned_ambulance_id);
  }
  if (action === 'dispatch_offered' || action === 'dispatch_cancelled') {
    const dispatchQuery = service
      .from('emergency_dispatches')
      .select('ambulance_id')
      .eq('emergency_id', emergency.id);
    const { data: offeredDispatch } =
      typeof dispatchId === 'string' && dispatchId
        ? await dispatchQuery.eq('id', dispatchId).maybeSingle()
        : await dispatchQuery.order('offered_at', { ascending: false }).limit(1).maybeSingle();
    if (offeredDispatch?.ambulance_id) {
      dispatchAmbulanceIds.add(offeredDispatch.ambulance_id);
    }
  }

  for (const ambId of dispatchAmbulanceIds) {
    await rest.channels.get(`sos:ambulance:${ambId}`).publish('emergency:update', payload);
  }

  if (emergency.assigned_hospital_id) {
    await rest.channels
      .get(`sos:hospital:${emergency.assigned_hospital_id}`)
      .publish('emergency:update', payload);
  }

  if (action === 'agency_dispatches_changed') {
    const { data: activeDispatches } = await service
      .from('emergency_agency_dispatches')
      .select('id,agency_id,status')
      .eq('emergency_id', emergency.id)
      .in('status', ['offered', 'acknowledged', 'en_route', 'on_scene']);

    for (const dispatch of activeDispatches ?? []) {
      await rest.channels.get(`sos:agency:${dispatch.agency_id}`).publish('emergency:update', {
        emergencyId: emergency.id,
        action,
        status: emergency.status,
        dispatchId: dispatch.id,
        agencyId: dispatch.agency_id,
        agencyStatus: dispatch.status,
        at: new Date().toISOString(),
      });
    }
  }

  if (agencyDispatch?.agency_id) {
    await rest.channels
      .get(`sos:agency:${agencyDispatch.agency_id}`)
      .publish('emergency:update', payload);
  }

  if (action === 'status_changed') {
    const { data: agencyDispatches } = await service
      .from('emergency_agency_dispatches')
      .select('id,agency_id,status')
      .eq('emergency_id', emergency.id)
      .in('status', ['offered', 'acknowledged', 'en_route', 'on_scene', 'cancelled']);

    const sent = new Set<string>();
    for (const dispatch of agencyDispatches ?? []) {
      if (sent.has(dispatch.agency_id)) continue;
      sent.add(dispatch.agency_id);
      await rest.channels.get(`sos:agency:${dispatch.agency_id}`).publish('emergency:update', {
        emergencyId: emergency.id,
        action,
        status: emergency.status,
        dispatchId: dispatch.id,
        agencyId: dispatch.agency_id,
        agencyStatus: dispatch.status,
        at: new Date().toISOString(),
      });
    }
  }

  return jsonResponse(req, { ok: true });
});
