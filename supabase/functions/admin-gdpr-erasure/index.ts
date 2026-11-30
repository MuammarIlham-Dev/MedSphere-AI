import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handleOptions, jsonResponse } from '../_shared/cors.ts';

interface ErasureBody {
  profileId?: unknown;
  notes?: unknown;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Method not allowed' }, 405);

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return jsonResponse(req, { error: 'Missing Authorization header' }, 401);

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return jsonResponse(req, { error: 'GDPR erasure service is not configured' }, 503);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return jsonResponse(req, { error: 'Unauthorized' }, 401);

    const { data: callerProfile } = await userClient
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();

    if (!callerProfile || !['admin', 'super_admin'].includes(callerProfile.role)) {
      return jsonResponse(req, { error: 'Forbidden: admin access required' }, 403);
    }

    const body = (await req.json().catch(() => ({}))) as ErasureBody;
    const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : '';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : null;
    if (!profileId) return jsonResponse(req, { error: 'profileId is required' }, 400);
    if (!UUID_RE.test(profileId)) return jsonResponse(req, { error: 'Invalid profileId' }, 400);

    const { data: targetProfile, error: targetError } = await adminClient
      .from('profiles')
      .select('id, role')
      .eq('id', profileId)
      .maybeSingle();

    if (targetError) {
      return jsonResponse(req, { error: 'Could not load target profile' }, 500);
    }
    if (!targetProfile) {
      return jsonResponse(req, { error: 'Target profile not found' }, 404);
    }
    if (['admin', 'super_admin'].includes(targetProfile.role)) {
      return jsonResponse(req, { error: 'Administrative accounts cannot be erased' }, 403);
    }

    // Revoke/ban auth.users identity first so auth failure leaves the queue item open for retry
    const { error: authUpdateError } = await adminClient.auth.admin.updateUserById(profileId, {
      ban_duration: '876000h',
      email: `erased-${profileId}@erased.medsphere.invalid`,
      email_confirm: true,
      user_metadata: { erased: true },
    });

    if (authUpdateError) {
      console.error('auth user deactivation error:', authUpdateError.message);
      return jsonResponse(req, { error: 'Could not deactivate auth account' }, 502);
    }

    // Ensure SQL-side anonymization runs whenever no completion is recorded after the latest request
    const [{ data: latestRequest }, { data: existingAudit }] = await Promise.all([
      adminClient
        .from('audit_logs')
        .select('created_at')
        .eq('action', 'gdpr.erasure_requested')
        .eq('record_id', profileId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      adminClient
        .from('audit_logs')
        .select('id, created_at')
        .eq('action', 'gdpr.erasure_completed')
        .eq('record_id', profileId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const alreadyCompletedCurrentRequest =
      Boolean(existingAudit?.id) &&
      (!latestRequest?.created_at ||
        new Date(existingAudit.created_at).getTime() >= new Date(latestRequest.created_at).getTime());

    if (!alreadyCompletedCurrentRequest) {
      const { error: rpcError } = await userClient.rpc('admin_execute_gdpr_erasure', {
        p_profile_id: profileId,
        p_notes: notes,
      });
      if (rpcError) {
        return jsonResponse(req, { error: rpcError.message }, 400);
      }
    }

    return jsonResponse(req, { erased: true, profileId });
  } catch (error) {
    console.error('admin-gdpr-erasure error:', error instanceof Error ? error.name : 'unknown');
    return jsonResponse(req, { error: 'GDPR erasure service failed' }, 500);
  }
});
