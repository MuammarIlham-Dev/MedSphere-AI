// Emergency escalation worker
// Deploy: supabase functions deploy emergency-escalation
// Secret: supabase secrets set EMERGENCY_ESCALATION_SECRET=<random-secret>
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import Ably from 'npm:ably';
import { handleOptions, jsonResponse, textResponse } from '../_shared/cors.ts';
import { sosOperatorChannel } from '../_shared/channels.ts';

const ESCALATION_HEADERS = 'x-emergency-escalation-secret';

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(digestA);
  const bytesB = new Uint8Array(digestB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req, ESCALATION_HEADERS);
  if (preflight) return preflight;
  if (req.method !== 'POST') {
    return textResponse(req, 'method not allowed', 405, ESCALATION_HEADERS);
  }

  const expected = Deno.env.get('EMERGENCY_ESCALATION_SECRET');
  const supplied = req.headers.get('x-emergency-escalation-secret');
  if (!expected || !supplied || !(await constantTimeEqual(supplied, expected))) {
    return textResponse(req, 'unauthorized', 401, ESCALATION_HEADERS);
  }

  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const ablyKey = Deno.env.get('ABLY_API_KEY');

  if (!serviceRoleKey || !supabaseUrl || !ablyKey) {
    return textResponse(
      req,
      'required server secrets are not configured',
      503,
      ESCALATION_HEADERS,
    );
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const ably = new Ably.Rest(ablyKey);

  const { data: emergencies, error } = await supabase
    .from('emergencies')
    .select('id,city,status')
    .in('status', ['active', 'dispatched', 'on_scene', 'transporting', 'arrived'])
    .limit(500);

  if (error) {
    console.error('emergency-escalation query error:', error.code ?? 'unknown');
    return textResponse(req, 'failed to load active emergencies', 500, ESCALATION_HEADERS);
  }

  let escalated = 0;

  for (const emergency of emergencies ?? []) {
    const { data: count, error: escalationError } = await supabase.rpc(
      'escalate_expired_emergency_agency_dispatches',
      { p_emergency_id: emergency.id },
    );

    if (escalationError) continue;
    const changed = Number(count ?? 0);
    escalated += Number.isFinite(changed) ? changed : 0;

    if (changed <= 0) continue;

    const { data: dispatches } = await supabase
      .from('emergency_agency_dispatches')
      .select('id,agency_id,status')
      .eq('emergency_id', emergency.id)
      .in('status', ['offered', 'acknowledged', 'en_route', 'on_scene']);

    const payload = {
      emergencyId: emergency.id,
      action: 'agency_dispatches_changed',
      status: emergency.status,
      at: new Date().toISOString(),
    };

    await ably.channels
      .get(sosOperatorChannel(emergency.city))
      .publish('emergency:update', payload);

    await ably.channels
      .get(`sos:emergency:${emergency.id}`)
      .publish('emergency:update', payload);

    for (const dispatch of dispatches ?? []) {
      await ably.channels
        .get(`sos:agency:${dispatch.agency_id}`)
        .publish('emergency:update', {
          ...payload,
          dispatchId: dispatch.id,
          agencyId: dispatch.agency_id,
          agencyStatus: dispatch.status,
        });
    }
  }

  return jsonResponse(
    req,
    {
      ok: true,
      processed: emergencies?.length ?? 0,
      escalated,
    },
    200,
    ESCALATION_HEADERS,
  );
});
