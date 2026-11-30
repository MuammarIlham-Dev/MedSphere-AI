// Deploy: supabase functions deploy ably-token
// Secret: supabase secrets set ABLY_API_KEY=keyId:keySecret
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import Ably from 'npm:ably';
import { handleOptions, jsonResponse, textResponse } from '../_shared/cors.ts';
import { sosOperatorChannel } from '../_shared/channels.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== 'POST') return textResponse(req, 'method not allowed', 405);

  const jwt = req.headers.get('Authorization')?.replace('Bearer ', '');
  if (!jwt) return textResponse(req, 'unauthorized', 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const ablyKey = Deno.env.get('ABLY_API_KEY');
  if (!supabaseUrl || !anonKey || !ablyKey) {
    return textResponse(req, 'realtime service is not configured', 503);
  }

  const supa = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data: { user }, error } = await supa.auth.getUser();
  if (error || !user) return textResponse(req, 'unauthorized', 401);

  const { data: profile } = await supa
    .from('profiles')
    .select('role, city')
    .eq('id', user.id)
    .single();

  const role = profile?.role ?? 'citizen';

  // Least-privilege per-resource capability matrix (no wildcard chat:* or track:* leakage)
  const capability: Record<string, string[]> = {
    [`notify:user:${user.id}`]: ['subscribe'],
    'presence:doctors': role === 'doctor' ? ['publish', 'subscribe', 'presence'] : ['subscribe', 'presence'],
  };

  // Scope chat channels strictly to conversations where the user is an authorized participant
  const { data: participations } = await supa
    .from('conversation_participants')
    .select('conversation_id')
    .eq('user_id', user.id)
    .limit(100);

  for (const row of participations ?? []) {
    if (row.conversation_id) {
      capability[`chat:${row.conversation_id}`] = ['publish', 'subscribe', 'presence'];
    }
  }

  // Scope doctor queue channels
  if (role === 'doctor') {
    const { data: doc } = await supa
      .from('doctors')
      .select('id')
      .eq('profile_id', user.id)
      .maybeSingle();
    if (doc?.id) {
      capability[`queue:doctor:${doc.id}`] = ['publish', 'subscribe'];
    }
  } else {
    capability['queue:doctor:*'] = ['subscribe'];
  }

  // Scope ambulance tracking channels strictly to assigned driver, active SOS reporter, or dispatchers
  if (role === 'ambulance_driver') {
    const { data: amb } = await supa
      .from('ambulances')
      .select('id')
      .eq('driver_id', user.id)
      .maybeSingle();
    if (amb?.id) {
      capability[`track:ambulance:${amb.id}`] = ['publish', 'subscribe'];
    }
  } else if (role === 'citizen' || role === 'doctor') {
    const { data: activeEmergency } = await supa
      .from('emergencies')
      .select('id, assigned_ambulance_id')
      .eq('reporter_id', user.id)
      .in('status', ['active', 'dispatched', 'on_scene', 'transporting', 'arrived'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (activeEmergency?.id) {
      capability[`sos:emergency:${activeEmergency.id}`] = ['subscribe'];
    }
    if (activeEmergency?.assigned_ambulance_id) {
      capability[`track:ambulance:${activeEmergency.assigned_ambulance_id}`] = ['subscribe'];
    }
  } else if (role === 'hospital') {
    capability['sos:operator:*'] = ['subscribe'];
    capability['track:ambulance:*'] = ['subscribe'];
    const { data: ownedHospitals } = await supa
      .from('hospitals')
      .select('id')
      .eq('owner_id', user.id);
    for (const hosp of ownedHospitals ?? []) {
      capability[`sos:hospital:${hosp.id}`] = ['subscribe'];
    }
  } else if (['emergency_operator', 'government', 'admin', 'super_admin'].includes(role)) {
    capability['track:ambulance:*'] = ['subscribe'];
    if (role === 'emergency_operator') {
      capability[sosOperatorChannel(profile?.city)] = ['subscribe'];
    } else {
      capability['sos:operator:*'] = ['subscribe'];
    }
  }

  const rest = new Ably.Rest(ablyKey);
  const tokenRequest = await rest.auth.createTokenRequest({
    clientId: user.id,
    capability: JSON.stringify(capability),
    ttl: 60 * 60 * 1000, // 1h
  });
  return jsonResponse(req, tokenRequest);
});
