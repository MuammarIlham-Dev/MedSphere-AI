import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handleOptions, jsonResponse } from '../_shared/cors.ts';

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
      return jsonResponse(req, { error: 'Laboratory document service is not configured' }, 503);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return jsonResponse(req, { error: 'Unauthorized' }, 401);

    const body = (await req.json().catch(() => ({}))) as { reportId?: unknown };
    const reportId = typeof body.reportId === 'string' ? body.reportId : '';
    if (!reportId) return jsonResponse(req, { error: 'Missing reportId' }, 400);

    const { data: rows, error: accessError } = await userClient.rpc('authorize_lab_report_document', {
      p_report_id: reportId,
    });
    if (accessError) {
      console.error('lab-report-document authorization denied:', accessError.code ?? 'unknown');
      return jsonResponse(req, { error: 'Access denied to laboratory document' }, 403);
    }

    const document = rows?.[0];
    if (!document?.bucket || !document?.path) {
      return jsonResponse(req, { error: 'Laboratory document unavailable' }, 404);
    }

    const { data: signed, error: signedError } = await adminClient.storage
      .from(document.bucket)
      .createSignedUrl(document.path, 300);

    if (signedError || !signed?.signedUrl) {
      console.error('lab-report-document signing error');
      return jsonResponse(req, { error: 'Could not issue laboratory document URL' }, 502);
    }

    return jsonResponse(req, {
      signedUrl: signed.signedUrl,
      expiresInSeconds: 300,
      reportId: document.report_id,
      reportCode: document.report_code,
      testName: document.test_name,
      mime: document.mime,
    });
  } catch (error) {
    console.error('lab-report-document error:', error instanceof Error ? error.name : 'unknown');
    return jsonResponse(req, { error: 'Laboratory document service failed' }, 500);
  }
});
