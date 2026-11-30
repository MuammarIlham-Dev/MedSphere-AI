import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handleOptions, jsonResponse } from '../_shared/cors.ts';
import { isValidAiResponseShape, redactPayloadPii, redactPii } from '../_shared/aiSafety.ts';

interface HistoryMessage {
  role?: string;
  content?: string;
}

interface AiRequestBody {
  task?: string;
  payload?: {
    symptoms?: unknown;
    duration?: unknown;
    severity?: unknown;
    history?: unknown;
    records?: unknown;
    cohort?: unknown;
    bulletNotes?: unknown;
    vitals?: unknown;
    diagnosisHint?: unknown;
    documentTitle?: unknown;
    rawText?: unknown;
  };
}

const ALLOWED_TASKS = new Set([
  'symptom_check',
  'summarize_timeline',
  'forecast_demand',
  'research_insights',
  'draft_soap_note',
  'extract_report_summary',
]);

const MODEL_NAME_REGEX = /^[a-zA-Z0-9._-]+$/;

function resolveAiModel(): string {
  const configured = Deno.env.get('AI_MODEL')?.trim();
  if (configured && MODEL_NAME_REGEX.test(configured)) {
    return configured;
  }
  return 'gemini-2.5-flash';
}

function formatHistoryEntries(entries: unknown[]): string {
  return entries
    .slice(-10)
    .map((entry) => {
      const m = (entry && typeof entry === 'object' ? entry : {}) as HistoryMessage;
      return `${m.role === 'ai' ? 'Assistant' : 'Patient'}: ${String(m.content ?? '').slice(0, 300)}`;
    })
    .join('\n');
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
      return jsonResponse(req, { error: 'AI service configuration missing' }, 500);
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

    const body = (await req.json().catch(() => ({}))) as AiRequestBody;
    const task = typeof body.task === 'string' ? body.task : '';
    const payload = body.payload;

    if (!task || !ALLOWED_TASKS.has(task)) {
      return jsonResponse(req, { error: 'Invalid or missing AI task' }, 400);
    }

    // Role-based access control per AI task
    if (task === 'summarize_timeline' && !['doctor', 'hospital', 'admin', 'super_admin', 'citizen'].includes(callerRole)) {
      return jsonResponse(req, { error: 'Forbidden for role' }, 403);
    }
    if (task === 'forecast_demand' && !['hospital', 'blood_bank', 'government', 'admin', 'super_admin'].includes(callerRole)) {
      return jsonResponse(req, { error: 'Forbidden: demand forecasting requires operational authority' }, 403);
    }
    if (task === 'research_insights' && !['researcher', 'government', 'admin', 'super_admin'].includes(callerRole)) {
      return jsonResponse(req, { error: 'Forbidden: research insights require researcher or public-health authority' }, 403);
    }
    if (task === 'draft_soap_note' && !['doctor', 'hospital', 'admin', 'super_admin'].includes(callerRole)) {
      return jsonResponse(req, { error: 'Forbidden: clinical scribe requires doctor, hospital, or admin authority' }, 403);
    }
    if (task === 'extract_report_summary' && !['citizen', 'doctor', 'hospital', 'laboratory', 'admin', 'super_admin'].includes(callerRole)) {
      return jsonResponse(req, { error: 'Forbidden for role' }, 403);
    }

    // Per-user hourly rate limit enforced in Postgres
    const { data: quotaRows, error: quotaError } = await supabase.rpc('consume_ai_rate_limit', {
      p_task: task,
      p_limit: 30,
      p_window_seconds: 3600,
    });
    if (quotaError) {
      console.error('AI rate-limit check failed', quotaError);
      return jsonResponse(req, { error: 'Unable to verify AI rate limit' }, 503);
    }
    const quota = Array.isArray(quotaRows) ? quotaRows[0] : quotaRows;
    if (quota && quota.allowed === false) {
      return jsonResponse(req, { error: 'Hourly AI request quota reached. Please try again later.' }, 429);
    }

    // 1. Direct integration with custom MedSphere AI Agent (RAG & safety pipeline)
    const customAgentUrl = Deno.env.get('MEDSPHERE_AI_AGENT_URL')?.trim();
    const customAgentKey = Deno.env.get('MEDSPHERE_AI_AGENT_KEY');

    if (customAgentUrl) {
      if (!customAgentUrl.startsWith('https://')) {
        console.warn('MEDSPHERE_AI_AGENT_URL rejected: must use https://');
      } else {
        const sanitizedAgentPayload = redactPayloadPii(payload);
        const agentRes = await fetch(customAgentUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(customAgentKey ? { Authorization: `Bearer ${customAgentKey}` } : {}),
            'X-User-Id': user.id,
          },
          body: JSON.stringify({ task, payload: sanitizedAgentPayload, userId: user.id }),
          signal: AbortSignal.timeout(15_000),
        });

        if (agentRes.ok) {
          let agentData: unknown;
          try {
            agentData = await agentRes.json();
          } catch {
            return jsonResponse(req, { error: 'Malformed response from AI agent' }, 502);
          }
          if (!isValidAiResponseShape(task, agentData)) {
            return jsonResponse(req, { error: 'Malformed response from AI agent' }, 502);
          }
          return jsonResponse(req, agentData);
        }
        console.warn('Custom MedSphere AI Agent returned non-200:', agentRes.status);
      }
    }

    // 2. Local fallback pipeline using Gemini with medical safety guardrails
    const apiKey = Deno.env.get('AI_API_KEY');
    if (!apiKey) {
      return jsonResponse(req, { error: 'AI service not configured' }, 503);
    }

    let systemInstruction = '';
    let userPrompt = '';

    if (task === 'symptom_check') {
      systemInstruction = `You are an AI medical assistant for MedSphere AI. Your role is to provide informational symptom guidance based on user input.
CRITICAL RULES:
1. You MUST explicitly state that you are an AI and your guidance is NOT a medical diagnosis.
2. Provide a structured response with possible causes and recommended next steps.
3. Keep it empathetic but clinical and objective.
4. ESCALATE TO EMERGENCY SERVICES IMMEDIATELY if symptoms indicate life-threatening conditions (e.g., severe chest pain, difficulty breathing, stroke symptoms).
5. DO NOT fabricate citations, false diagnoses, or unsubstantiated claims. Base responses on established medical triage protocols.
6. Output in JSON format with fields: "guidance" (markdown string), "confidence" (High, Medium, or Low), and "disclaimer" (boolean true).`;

      const symptoms = String(payload?.symptoms ?? '').slice(0, 500);
      const duration = String(payload?.duration ?? '').slice(0, 100);
      const severity = String(payload?.severity ?? '').slice(0, 100);
      if (!symptoms.trim()) {
        return jsonResponse(req, { error: 'Symptoms are required' }, 400);
      }

      let formattedHistory = 'None';
      if (Array.isArray(payload?.history)) {
        formattedHistory = formatHistoryEntries(payload.history);
      } else if (typeof payload?.history === 'string' && payload.history.trim()) {
        try {
          const parsed: unknown = JSON.parse(payload.history);
          formattedHistory = Array.isArray(parsed)
            ? formatHistoryEntries(parsed)
            : payload.history.slice(0, 2000);
        } catch {
          formattedHistory = payload.history.slice(0, 2000);
        }
      }

      userPrompt = `User is experiencing the following:
Symptoms: ${symptoms}
Duration: ${duration}
Severity: ${severity}
Conversation History:
${formattedHistory}
Please provide guidance as JSON.`;
    } else if (task === 'summarize_timeline') {
      const records = Array.isArray(payload?.records) ? payload.records.slice(0, 50) : [];
      const serialized = JSON.stringify(records, null, 2);
      if (serialized.length > 24000) {
        return jsonResponse(req, { error: 'Timeline payload exceeds maximum allowed size (24 KB)' }, 400);
      }
      systemInstruction = `You are a medical record summarizer. You take a list of chronological medical events and summarize them into a concise, easy-to-read chronological overview for a doctor.
Output in JSON format with a single field: "summary" (markdown string).`;
      userPrompt = `Please summarize the following patient history:\n${serialized}`;
    } else if (task === 'forecast_demand') {
      const history = Array.isArray(payload?.history) ? payload.history.slice(0, 90) : [];
      const serialized = JSON.stringify(history, null, 2);
      if (serialized.length > 16000) {
        return jsonResponse(req, { error: 'Forecast history payload exceeds maximum allowed size (16 KB)' }, 400);
      }
      systemInstruction = `You are a healthcare logistics AI. Analyze the historical usage data and predict demand for the next 7 days.
Output in JSON format with fields: "forecast" (markdown string explaining the trend) and "confidence" (High, Medium, or Low).`;
      userPrompt = `Historical data: ${serialized}\nProvide the forecast.`;
    } else if (task === 'research_insights') {
      if (!Array.isArray(payload?.cohort) || payload.cohort.length > 500) {
        return jsonResponse(req, { error: 'A cohort array with at most 500 aggregate rows is required' }, 400);
      }
      systemInstruction = `You are a public-health research assistant. Analyze only the supplied aggregate cohort rows. Never infer individual patient details or claim causation. Clearly qualify uncertainty.
Return a JSON array of at most four objects with fields: "title" (string), "summary" (string), "confidence" (integer 0-100), and "tags" (array of short strings).`;
      userPrompt = `Analyze these k-anonymous aggregate cohort rows and suggest research hypotheses:\n${JSON.stringify(payload.cohort, null, 2)}`;
    } else if (task === 'draft_soap_note') {
      const rawNotes = typeof payload?.bulletNotes === 'string' ? payload.bulletNotes.trim() : '';
      if (!rawNotes) {
        return jsonResponse(req, { error: 'Encounter bullet notes are required' }, 400);
      }
      if (rawNotes.length > 8000) {
        return jsonResponse(req, { error: 'Bullet notes exceed maximum allowed size (8 KB)' }, 400);
      }
      let vitalsSummary = 'None provided';
      if (typeof payload?.vitals === 'string' && payload.vitals.trim()) {
        vitalsSummary = payload.vitals.trim().slice(0, 2000);
      } else if (payload?.vitals && typeof payload.vitals === 'object' && !Array.isArray(payload.vitals)) {
        vitalsSummary = JSON.stringify(payload.vitals).slice(0, 2000);
      }
      const diagnosisHint = typeof payload?.diagnosisHint === 'string'
        ? payload.diagnosisHint.trim().slice(0, 500)
        : '';

      systemInstruction = `You are a clinical documentation scribe assistant for licensed clinicians in MedSphere AI. Convert the supplied encounter notes, vitals, and optional working diagnosis hint into structured SOAP guidance.
CRITICAL RULES:
1. Rely strictly on the supplied inputs; NEVER fabricate vitals, examination findings, allergies, or test results.
2. Flag missing clinical information clearly where relevant.
3. This output is a clinician-reviewed draft, NOT an autonomous diagnosis or prescription.
4. Output in JSON format with fields: "subjective" (string), "objective" (string), "assessment" (string), "care_plan" (string), and "disclaimer" (boolean true).`;

      userPrompt = `Encounter Bullet Notes:
${rawNotes}

Recorded Vitals:
${vitalsSummary}

Working Diagnosis Hint:
${diagnosisHint || 'None provided'}

Return structured SOAP JSON.`;
    } else if (task === 'extract_report_summary') {
      const rawTextInput = typeof payload?.rawText === 'string' ? payload.rawText.trim() : '';
      if (!rawTextInput) {
        return jsonResponse(req, { error: 'Document text is required' }, 400);
      }
      if (rawTextInput.length > 24000) {
        return jsonResponse(req, { error: 'Document text exceeds maximum allowed size (24 KB)' }, 400);
      }
      const documentTitle = typeof payload?.documentTitle === 'string' && payload.documentTitle.trim()
        ? payload.documentTitle.trim().slice(0, 200)
        : 'Medical Report';

      systemInstruction = `You are a medical report and OCR summary assistant for MedSphere AI. Extract key biomarkers and concise document takeaways strictly from the supplied text.
CRITICAL RULES:
1. Report only values and facts actually present in the supplied document text; NEVER invent lab values or clinical diagnoses.
2. Keep takeaways clear, structured, and objective.
3. Include a clear medical disclaimer stating this summary is informational only and must be confirmed with a licensed clinician.
4. Output in JSON format with fields: "summary" (concise markdown string), "biomarkers" (array of objects with "name", "value", optional "reference_range", and optional "status" in ["normal","high","low","abnormal","info"]), "takeaways" (array of short strings), and "disclaimer" (string).`;

      userPrompt = `Document Title: ${documentTitle}
Document Text:
${rawTextInput}

Extract key biomarkers, concise takeaways, and include a medical disclaimer as JSON.`;
    }

    const aiModel = resolveAiModel();
    const sanitizedPrompt = redactPii(userPrompt);

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(aiModel)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemInstruction }] },
          contents: [{ parts: [{ text: sanitizedPrompt }] }],
          generationConfig: { response_mime_type: 'application/json' },
        }),
        signal: AbortSignal.timeout(20_000),
      },
    );

    if (!response.ok) {
      console.error('LLM Error:', response.status);
      return jsonResponse(req, { error: 'AI generation service unavailable' }, 502);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const textOutput = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!textOutput) {
      return jsonResponse(req, { error: 'Empty response from AI provider' }, 502);
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(textOutput);
    } catch {
      return jsonResponse(req, { error: 'Malformed response from AI provider' }, 502);
    }

    if (!isValidAiResponseShape(task, parsedJson)) {
      return jsonResponse(req, { error: 'Malformed response from AI provider' }, 502);
    }

    return jsonResponse(req, parsedJson);
  } catch (error) {
    console.error('AI assistant error:', error);
    return jsonResponse(req, { error: 'AI assistant request failed' }, 500);
  }
});
