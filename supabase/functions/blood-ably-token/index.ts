import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import Ably from 'npm:ably';
import { handleOptions, jsonResponse, textResponse } from '../_shared/cors.ts';
import { bloodCityChannel } from '../_shared/channels.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== 'POST') return textResponse(req, 'method not allowed', 405);

  const jwt = req.headers.get('Authorization')?.replace('Bearer ', '');
  if (!jwt) return textResponse(req, 'unauthorized', 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !anonKey) return textResponse(req, 'service not configured', 503);

  const supabase = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });

  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return textResponse(req, 'unauthorized', 401);

  const { data: profile } = await supabase
    .from('profiles')
    .select('role,city')
    .eq('id', user.id)
    .single();

  const capabilities: Record<string, string[]> = {};
  const add = (channel: string, modes: string[]) => {
    capabilities[channel] = Array.from(new Set([...(capabilities[channel] ?? []), ...modes]));
  };

  if (profile?.role === 'admin' || profile?.role === 'super_admin') {
    add('chat:blood:*', ['subscribe']);
  }

  if (profile?.role === 'citizen' && profile.city) {
    add(bloodCityChannel(profile.city), ['subscribe']);
  }

  if (profile?.role === 'hospital') {
    const { data: hospital } = await supabase
      .from('hospitals')
      .select('id,city')
      .eq('owner_id', user.id)
      .maybeSingle();
    if (hospital?.id) {
      add(`chat:blood:hospital:${hospital.id}`, ['subscribe']);
      if (hospital.city) add(bloodCityChannel(hospital.city), ['subscribe']);
    }
  }

  if (profile?.role === 'blood_bank') {
    const { data: bank } = await supabase
      .from('blood_banks')
      .select('id,city')
      .eq('owner_id', user.id)
      .maybeSingle();
    if (bank?.id) {
      add(`chat:blood:bank:${bank.id}`, ['subscribe']);
      if (bank.city) add(bloodCityChannel(bank.city), ['subscribe']);
    }
  }

  const key = Deno.env.get('ABLY_API_KEY');
  if (!key) return textResponse(req, 'Ably is not configured', 503);

  const rest = new Ably.Rest(key);
  const request = await rest.auth.createTokenRequest({
    clientId: user.id,
    capability: JSON.stringify(capabilities),
    ttl: 60 * 60 * 1000,
  });

  return jsonResponse(req, request);
});
