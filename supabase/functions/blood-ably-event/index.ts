import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import Ably from 'npm:ably';
import { handleOptions, jsonResponse, textResponse } from '../_shared/cors.ts';
import { bloodCityChannel } from '../_shared/channels.ts';

type EventAction = 'created' | 'closed' | 'response_changed' | 'coverage_changed';
const ALLOWED_ACTIONS = new Set<EventAction>(['created', 'closed', 'response_changed', 'coverage_changed']);

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== 'POST') return textResponse(req, 'method not allowed', 405);

  const jwt = req.headers.get('Authorization')?.replace('Bearer ', '');
  if (!jwt) return textResponse(req, 'unauthorized', 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return textResponse(req, 'service not configured', 503);

  const authClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });

  const { data: { user }, error } = await authClient.auth.getUser();
  if (error || !user) return textResponse(req, 'unauthorized', 401);

  const body = (await req.json().catch(() => null)) as { requestId?: string; action?: EventAction } | null;
  if (!body?.requestId || !body.action || !ALLOWED_ACTIONS.has(body.action)) {
    return textResponse(req, 'valid requestId and action are required', 400);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const { data: request } = await supabase
    .from('blood_requests')
    .select('id,hospital_id,broadcast_mode')
    .eq('id', body.requestId)
    .maybeSingle();

  if (!request?.id || !request.hospital_id) {
    return textResponse(req, 'blood request not found', 404);
  }

  const { data: hospital } = await supabase
    .from('hospitals')
    .select('id,owner_id,city,verification')
    .eq('id', request.hospital_id)
    .maybeSingle();

  const { data: donorRow } = await supabase
    .from('blood_donors')
    .select('id')
    .eq('profile_id', user.id)
    .maybeSingle();

  const { data: response } = donorRow?.id
    ? await supabase
        .from('blood_broadcast_responses')
        .select('id,donor_id')
        .eq('request_id', request.id)
        .eq('donor_id', donorRow.id)
        .limit(1)
    : { data: null };

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
  const { data: bank } = await supabase.from('blood_banks').select('id,owner_id,city,hospital_id').eq('owner_id', user.id).maybeSingle();

  const hospitalOwner = hospital?.owner_id === user.id;
  const donorResponder = !!response?.length;
  const bankOperator = !!bank && (
    bank.hospital_id === hospital?.id ||
    (hospital?.city && bank.city
      ? hospital.city.trim().toLowerCase() === bank.city.trim().toLowerCase()
      : false)
  );
  const privileged = profile?.role === 'admin' || profile?.role === 'super_admin';

  const authorized =
    privileged ||
    (hospitalOwner && ['created', 'closed', 'response_changed', 'coverage_changed'].includes(body.action)) ||
    (donorResponder && body.action === 'response_changed') ||
    (bankOperator && body.action === 'coverage_changed');

  if (!authorized || hospital?.verification !== 'verified') {
    return textResponse(req, 'forbidden', 403);
  }

  const key = Deno.env.get('ABLY_API_KEY');
  if (!key) return textResponse(req, 'Ably is not configured', 503);

  const payload = {
    requestId: request.id,
    hospitalId: request.hospital_id,
    hospitalCity: hospital.city,
    mode: request.broadcast_mode ?? 'normal',
    action: body.action,
  };

  const rest = new Ably.Rest(key);
  const channels = [`chat:blood:hospital:${request.hospital_id}`];
  if (hospital.city) channels.push(bloodCityChannel(hospital.city));

  await Promise.all(
    channels.map((channel) => rest.channels.get(channel).publish('blood:broadcast', payload)),
  );

  return jsonResponse(req, { published: true });
});
