// Deploy: supabase functions deploy emergency-ably-token
// Secret: supabase secrets set ABLY_API_KEY=keyId:keySecret
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import Ably from 'npm:ably';
import { handleOptions, jsonResponse, textResponse } from '../_shared/cors.ts';
import { sosOperatorChannel } from '../_shared/channels.ts';

const ACTIVE = ['active', 'dispatched', 'on_scene', 'transporting', 'arrived'];

interface AgencyStatus {
  is_active?: boolean;
  verification?: string;
}

interface AgencyMembershipRow {
  agency_id: string;
  emergency_agencies: AgencyStatus | AgencyStatus[] | null;
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== 'POST') return textResponse(req, 'method not allowed', 405);

  const jwt = req.headers.get('Authorization')?.replace('Bearer ', '');
  if (!jwt) return textResponse(req, 'unauthorized', 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const apiKey = Deno.env.get('ABLY_API_KEY');
  if (!supabaseUrl || !anonKey || !apiKey) {
    return textResponse(req, 'realtime service is not configured', 503);
  }

  const supa = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });

  const { data: { user }, error: authError } = await supa.auth.getUser();
  if (authError || !user) return textResponse(req, 'unauthorized', 401);

  const { data: profile } = await supa
    .from('profiles')
    .select('role,city')
    .eq('id', user.id)
    .single();

  const role = profile?.role ?? 'citizen';
  const capability: Record<string, string[]> = {};

  if (role === 'emergency_operator') {
    capability[sosOperatorChannel(profile?.city)] = ['subscribe'];
    capability['track:ambulance:*'] = ['subscribe'];
  }

  if (['admin', 'super_admin'].includes(role)) {
    capability['sos:operator:*'] = ['subscribe'];
    capability['track:ambulance:*'] = ['subscribe'];
  }

  if (role === 'government') {
    capability[sosOperatorChannel(profile?.city)] = ['subscribe'];
  }

  if (role === 'ambulance_driver') {
    const { data: ambulances } = await supa
      .from('ambulances')
      .select('id')
      .eq('driver_id', user.id);

    for (const ambulance of ambulances ?? []) {
      capability[`sos:ambulance:${ambulance.id}`] = ['subscribe'];
      capability[`track:ambulance:${ambulance.id}`] = ['publish', 'subscribe'];
    }
  }

  if (role === 'emergency_responder') {
    const { data: memberships } = await supa
      .from('emergency_agency_members')
      .select('agency_id, emergency_agencies!inner(is_active,verification)')
      .eq('user_id', user.id)
      .eq('is_active', true);

    for (const membership of (memberships ?? []) as AgencyMembershipRow[]) {
      const agencyMeta = Array.isArray(membership.emergency_agencies)
        ? membership.emergency_agencies[0]
        : membership.emergency_agencies;
      if (agencyMeta?.is_active && agencyMeta?.verification === 'verified') {
        capability[`sos:agency:${membership.agency_id}`] = ['subscribe'];
      }
    }
  }

  if (role === 'hospital') {
    const { data: hospitals } = await supa
      .from('hospitals')
      .select('id')
      .eq('owner_id', user.id);

    for (const hosp of hospitals ?? []) {
      capability[`sos:hospital:${hosp.id}`] = ['subscribe'];
    }
  }

  if (role === 'citizen' || role === 'doctor') {
    const { data: emergencies } = await supa
      .from('emergencies')
      .select('id,assigned_ambulance_id')
      .eq('reporter_id', user.id)
      .in('status', ACTIVE)
      .order('created_at', { ascending: false })
      .limit(1);

    const emergency = emergencies?.[0];
    if (emergency?.id) {
      capability[`sos:emergency:${emergency.id}`] = ['subscribe'];
      if (emergency.assigned_ambulance_id) {
        capability[`track:ambulance:${emergency.assigned_ambulance_id}`] = ['subscribe'];
      }
    }
  }

  const rest = new Ably.Rest(apiKey);
  const tokenRequest = await rest.auth.createTokenRequest({
    clientId: user.id,
    capability: JSON.stringify(capability),
    ttl: 60 * 60 * 1000,
  });

  return jsonResponse(req, tokenRequest);
});
