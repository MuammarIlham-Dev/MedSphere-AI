import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { buildCorsHeaders, handleOptions, jsonResponse } from '../_shared/cors.ts';
import { validateAegisBaseUrl, validateReportUploadMeta } from '../_shared/medicalRag.ts';

const ALLOWED_ROLES = new Set(['citizen', 'admin', 'super_admin']);
const RATE_LIMITED_ACTIONS = new Set(['start_session', 'send_turn', 'extract_report', 'export_report']);
const ALLOWED_EXPORT_FORMATS = new Set(['pdf', 'docx', 'markdown', 'csv', 'xlsx']);

interface RagProxyRequest {
  action?: string;
  session_id?: string;
  dependent_id?: string | null;
  subject_label?: string | null;
  initial_message?: string | null;
  intake_patch?: Record<string, unknown> | null;
  message?: string;
  dataset_id?: string | null;
  top_k?: number;
  min_dense_score?: number;
  min_sparse_score?: number;
  strictness?: string;
  telehealth_only?: boolean | null;
  filename?: string;
  content_base64?: string;
  verified_answer?: Record<string, unknown>;
  format?: string;
  title?: string;
}

function getAegisConfig(): { baseUrl: string; apiKey: string } | null {
  const allowLocalHttp = Deno.env.get('AEGIS_ALLOW_LOCAL_HTTP') === 'true';
  const baseUrl = validateAegisBaseUrl(Deno.env.get('AEGIS_RAG_URL'), allowLocalHttp);
  const apiKey = (Deno.env.get('AEGIS_API_KEY') ?? '').trim();
  if (!baseUrl || !apiKey) {
    return null;
  }
  return { baseUrl, apiKey };
}

function ragUnavailable(req: Request, detail = 'Medical RAG assistant service is currently offline or unconfigured.'): Response {
  return jsonResponse(req, { error: detail, code: 'RAG_UNAVAILABLE' }, 503);
}

function buildAegisHeaders(apiKey: string, userId: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    'x-aegis-key': apiKey,
    'x-user-id': userId,
    ...extra,
  };
}

async function consumeRagRateLimit(
  supabase: SupabaseClient,
  req: Request,
): Promise<Response | null> {
  const { data: quotaRows, error: quotaError } = await supabase.rpc('consume_ai_rate_limit', {
    p_task: 'medical_rag',
    p_limit: 60,
    p_window_seconds: 3600,
  });
  if (quotaError) {
    console.error('Medical RAG rate-limit check failed:', quotaError);
    return jsonResponse(req, { error: 'Unable to verify AI rate limit' }, 503);
  }
  const quota = Array.isArray(quotaRows) ? quotaRows[0] : quotaRows;
  if (quota && quota.allowed === false) {
    return jsonResponse(req, { error: 'Hourly Medical AI request quota reached. Please try again later.' }, 429);
  }
  return null;
}

async function verifySessionOwnership(
  supabase: SupabaseClient,
  userId: string,
  aegisSessionId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from('medical_rag_sessions')
    .select('id')
    .eq('aegis_session_id', aegisSessionId)
    .eq('owner_id', userId)
    .maybeSingle();
  return Boolean(data?.id);
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== 'POST') return jsonResponse(req, { error: 'Method not allowed' }, 405);

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return jsonResponse(req, { error: 'Missing Authorization header' }, 401);

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    if (!supabaseUrl || !supabaseAnonKey) {
      return jsonResponse(req, { error: 'Supabase configuration missing' }, 500);
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return jsonResponse(req, { error: 'Unauthorized' }, 401);

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();
    const callerRole = profile?.role ?? 'citizen';
    if (!ALLOWED_ROLES.has(callerRole)) {
      return jsonResponse(req, { error: 'Forbidden: citizen or admin authority required' }, 403);
    }

    const contentType = (req.headers.get('Content-Type') ?? '').toLowerCase();

    // Multipart upload path -> extract_report
    if (contentType.startsWith('multipart/form-data')) {
      const rateResp = await consumeRagRateLimit(supabase, req);
      if (rateResp) return rateResp;

      const aegis = getAegisConfig();
      if (!aegis) return ragUnavailable(req);

      const form = await req.formData();
      const fileEntry = form.get('file');
      const sessionIdEntry = form.get('session_id');
      const sessionId = typeof sessionIdEntry === 'string' && sessionIdEntry.trim() ? sessionIdEntry.trim() : null;

      if (!(fileEntry instanceof File)) {
        return jsonResponse(req, { error: 'Missing written report file.' }, 400);
      }

      const fileCheck = validateReportUploadMeta(fileEntry.name, fileEntry.size);
      if (!fileCheck.ok) {
        return jsonResponse(req, { error: fileCheck.error }, 400);
      }

      if (sessionId) {
        const owns = await verifySessionOwnership(supabase, user.id, sessionId);
        if (!owns) return jsonResponse(req, { error: 'Medical session not found.' }, 404);
      }

      const outbound = new FormData();
      outbound.append('file', fileEntry, fileCheck.sanitizedName);
      if (sessionId) outbound.append('session_id', sessionId);

      let upstream: Response;
      try {
        upstream = await fetch(`${aegis.baseUrl}/v1/medical/reports/extract`, {
          method: 'POST',
          headers: buildAegisHeaders(aegis.apiKey, user.id),
          body: outbound,
          signal: AbortSignal.timeout(25_000),
        });
      } catch {
        return ragUnavailable(req);
      }

      const payload = await upstream.json().catch(() => ({ error: 'Invalid OCR response from AegisRAG' }));
      return jsonResponse(req, payload, upstream.status);
    }

    const body = (await req.json().catch(() => ({}))) as RagProxyRequest;
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    if (!action) {
      return jsonResponse(req, { error: 'Missing action field' }, 400);
    }

    if (action === 'list_sessions') {
      const { data: sessions, error } = await supabase
        .from('medical_rag_sessions')
        .select('id, aegis_session_id, dependent_id, subject_label, chief_complaint, status, urgency, progress_pct, recommended_specialties, last_turn_summary, created_at, updated_at')
        .eq('owner_id', user.id)
        .order('updated_at', { ascending: false })
        .limit(20);
      if (error) {
        return jsonResponse(req, { error: 'Failed to load medical sessions' }, 500);
      }
      return jsonResponse(req, { sessions: sessions ?? [] });
    }

    const aegis = getAegisConfig();
    if (!aegis) {
      return ragUnavailable(req);
    }

    if (action === 'health') {
      try {
        const res = await fetch(`${aegis.baseUrl}/v1/health`, {
          method: 'GET',
          signal: AbortSignal.timeout(5_000),
        });
        if (!res.ok) return ragUnavailable(req);
        const health = await res.json();
        return jsonResponse(req, { available: true, ...health }, 200);
      } catch {
        return ragUnavailable(req);
      }
    }

    if (RATE_LIMITED_ACTIONS.has(action)) {
      const rateResp = await consumeRagRateLimit(supabase, req);
      if (rateResp) return rateResp;
    }

    if (action === 'start_session') {
      const dependentId = typeof body.dependent_id === 'string' && body.dependent_id.trim()
        ? body.dependent_id.trim()
        : null;
      if (dependentId) {
        const { data: dep } = await supabase
          .from('patient_dependents')
          .select('id')
          .eq('id', dependentId)
          .eq('guardian_id', user.id)
          .maybeSingle();
        if (!dep?.id) {
          return jsonResponse(req, { error: 'Dependent profile not found' }, 404);
        }
      }

      let upstream: Response;
      try {
        upstream = await fetch(`${aegis.baseUrl}/v1/medical/sessions`, {
          method: 'POST',
          headers: buildAegisHeaders(aegis.apiKey, user.id, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            initial_message: body.initial_message ?? null,
            intake_patch: body.intake_patch ?? null,
          }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch {
        return ragUnavailable(req);
      }

      if (!upstream.ok) {
        const errBody = await upstream.json().catch(() => ({ error: 'Failed to create medical session' }));
        return jsonResponse(req, errBody, upstream.status === 401 ? 502 : upstream.status);
      }

      const snap = (await upstream.json()) as {
        session_id: string;
        progress_pct?: number;
        intake_state?: Record<string, unknown>;
      };
      const subjectLabel = typeof body.subject_label === 'string' && body.subject_label.trim()
        ? body.subject_label.trim().slice(0, 80)
        : 'Self';
      const chiefComplaint = typeof snap.intake_state?.chief_complaint === 'string'
        ? snap.intake_state.chief_complaint.slice(0, 200)
        : null;

      const { data: record, error: insertError } = await supabase
        .from('medical_rag_sessions')
        .insert({
          aegis_session_id: snap.session_id,
          owner_id: user.id,
          dependent_id: dependentId,
          subject_label: subjectLabel,
          chief_complaint: chiefComplaint,
          status: 'NEEDS_INTAKE',
          urgency: 'routine',
          progress_pct: Math.min(100, Math.max(0, Math.round(Number(snap.progress_pct ?? 0)))),
          intake_snapshot: snap.intake_state ?? {},
        })
        .select('id, aegis_session_id, dependent_id, subject_label, chief_complaint, status, urgency, progress_pct, recommended_specialties, last_turn_summary, created_at, updated_at')
        .single();

      if (insertError) {
        console.error('Failed persisting medical_rag_sessions row:', insertError);
      }

      return jsonResponse(req, { session: snap, record: record ?? null }, 200);
    }

    if (action === 'get_session') {
      const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
      if (!sessionId) return jsonResponse(req, { error: 'session_id is required' }, 400);

      const owns = await verifySessionOwnership(supabase, user.id, sessionId);
      if (!owns) return jsonResponse(req, { error: 'Medical session not found' }, 404);

      let upstream: Response;
      try {
        upstream = await fetch(`${aegis.baseUrl}/v1/medical/sessions/${encodeURIComponent(sessionId)}`, {
          method: 'GET',
          headers: buildAegisHeaders(aegis.apiKey, user.id),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        return ragUnavailable(req);
      }

      const payload = await upstream.json().catch(() => ({ error: 'Invalid session response' }));
      return jsonResponse(req, payload, upstream.status);
    }

    if (action === 'send_turn') {
      const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
      if (!sessionId) return jsonResponse(req, { error: 'session_id is required' }, 400);

      const owns = await verifySessionOwnership(supabase, user.id, sessionId);
      if (!owns) return jsonResponse(req, { error: 'Medical session not found' }, 404);

      let upstream: Response;
      try {
        upstream = await fetch(`${aegis.baseUrl}/v1/medical/sessions/${encodeURIComponent(sessionId)}/turn`, {
          method: 'POST',
          headers: buildAegisHeaders(aegis.apiKey, user.id, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            message: typeof body.message === 'string' ? body.message : '',
            intake_patch: body.intake_patch ?? null,
            dataset_id: body.dataset_id ?? null,
            top_k: body.top_k ?? 5,
            min_dense_score: body.min_dense_score ?? 0.35,
            min_sparse_score: body.min_sparse_score ?? 0.8,
            strictness: body.strictness ?? 'drop_ungrounded',
            telehealth_only: body.telehealth_only ?? null,
          }),
          signal: AbortSignal.timeout(25_000),
        });
      } catch {
        return ragUnavailable(req);
      }

      const turnData = await upstream.json().catch(() => ({ error: 'Invalid response from AegisRAG' })) as Record<string, unknown>;
      if (upstream.ok) {
        const intakeState = (turnData.intake_state ?? {}) as Record<string, unknown>;
        const triage = (turnData.triage ?? {}) as Record<string, unknown>;
        const rawSpecs = Array.isArray(triage.recommended_specialties) ? triage.recommended_specialties : [];
        const specialties = rawSpecs
          .map((item) => (item && typeof item === 'object' ? String((item as Record<string, unknown>).specialty ?? '') : ''))
          .filter(Boolean)
          .slice(0, 4);

        const chiefComplaint = typeof intakeState.chief_complaint === 'string'
          ? intakeState.chief_complaint.slice(0, 200)
          : null;
        const assistantMessage = typeof turnData.assistant_message === 'string'
          ? turnData.assistant_message.slice(0, 400)
          : null;

        await supabase
          .from('medical_rag_sessions')
          .update({
            status: typeof turnData.status === 'string' ? turnData.status : 'NEEDS_INTAKE',
            urgency: typeof turnData.urgency === 'string' ? turnData.urgency : 'routine',
            progress_pct: Math.min(100, Math.max(0, Math.round(Number(turnData.progress_pct ?? 0)))),
            chief_complaint: chiefComplaint,
            recommended_specialties: specialties,
            last_turn_summary: assistantMessage,
            intake_snapshot: intakeState,
            updated_at: new Date().toISOString(),
          })
          .eq('aegis_session_id', sessionId)
          .eq('owner_id', user.id);
      }

      return jsonResponse(req, turnData, upstream.status);
    }

    if (action === 'extract_report') {
      const filename = typeof body.filename === 'string' ? body.filename : '';
      const contentBase64 = typeof body.content_base64 === 'string' ? body.content_base64 : '';
      const approxBytes = Math.floor((contentBase64.length * 3) / 4);
      const check = validateReportUploadMeta(filename, approxBytes);
      if (!check.ok) return jsonResponse(req, { error: check.error }, 400);

      const sessionId = typeof body.session_id === 'string' && body.session_id.trim() ? body.session_id.trim() : null;
      if (sessionId) {
        const owns = await verifySessionOwnership(supabase, user.id, sessionId);
        if (!owns) return jsonResponse(req, { error: 'Medical session not found' }, 404);
      }

      let upstream: Response;
      try {
        upstream = await fetch(`${aegis.baseUrl}/v1/medical/reports/extract`, {
          method: 'POST',
          headers: buildAegisHeaders(aegis.apiKey, user.id, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            filename: check.sanitizedName,
            content_base64: contentBase64,
            session_id: sessionId,
          }),
          signal: AbortSignal.timeout(25_000),
        });
      } catch {
        return ragUnavailable(req);
      }

      const payload = await upstream.json().catch(() => ({ error: 'Invalid OCR response from AegisRAG' }));
      return jsonResponse(req, payload, upstream.status);
    }

    if (action === 'export_report') {
      const fmt = typeof body.format === 'string' ? body.format.toLowerCase().trim() : 'pdf';
      if (!ALLOWED_EXPORT_FORMATS.has(fmt)) {
        return jsonResponse(req, { error: 'Unsupported export format' }, 400);
      }
      if (!body.verified_answer || typeof body.verified_answer !== 'object') {
        return jsonResponse(req, { error: 'verified_answer is required for export' }, 400);
      }

      let upstream: Response;
      try {
        upstream = await fetch(`${aegis.baseUrl}/v1/agent/export`, {
          method: 'POST',
          headers: buildAegisHeaders(aegis.apiKey, user.id, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            verified_answer: body.verified_answer,
            format: fmt,
            title: typeof body.title === 'string' && body.title.trim()
              ? body.title.trim().slice(0, 120)
              : 'MedSphere Pre-Visit Summary',
          }),
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        return ragUnavailable(req);
      }

      if (!upstream.ok) {
        const errPayload = await upstream.json().catch(() => ({ error: 'Export failed' }));
        return jsonResponse(req, errPayload, upstream.status);
      }

      const bytes = await upstream.arrayBuffer();
      const upstreamType = upstream.headers.get('Content-Type') ?? 'application/octet-stream';
      const safeExt = fmt === 'markdown' ? 'md' : fmt;
      return new Response(bytes, {
        status: 200,
        headers: {
          ...buildCorsHeaders(req),
          'Content-Type': upstreamType,
          'Content-Disposition': `attachment; filename="medsphere_previsit_summary.${safeExt}"`,
        },
      });
    }

    return jsonResponse(req, { error: `Unknown action: ${action}` }, 400);
  } catch (error) {
    console.error('medical-rag proxy error:', error);
    return jsonResponse(req, { error: 'Medical RAG proxy request failed' }, 500);
  }
});
