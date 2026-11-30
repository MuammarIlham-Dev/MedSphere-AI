import { supabase } from '@/lib/supabase';
import { env } from '@/lib/env';
import { ApiError } from '@/lib/api';
import { mapTriageSpecialtyToDirectoryTerms } from '@/lib/medicalSpecialtyMap';
import type { SupabaseDoctor } from '@/components/hospital/DoctorCard';

export const RAG_UNAVAILABLE_CODE = 'RAG_UNAVAILABLE';
export const MAX_REPORT_BYTES = 20 * 1024 * 1024;
const ALLOWED_REPORT_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.bmp', '.tiff', '.tif']);

export type UrgencyLevel = 'emergency' | 'urgent' | 'routine' | 'self_care_info';
export type MedicalSessionStatus =
  | 'NEEDS_INTAKE'
  | 'EMERGENCY_ESCALATION'
  | 'TRIAGE_COMPLETE'
  | 'EVIDENCE_ONLY_LLM_UNAVAILABLE';
export type RagExportFormat = 'pdf' | 'docx' | 'markdown' | 'csv' | 'xlsx';

export interface IntakePatch {
  chief_complaint?: string | null;
  age?: number | null;
  biological_sex?: string | null;
  duration?: string | null;
  severity?: number | null;
  associated_symptoms?: string[] | null;
  medical_history_and_meds?: string | null;
}

export interface AttachedReportSummary {
  filename: string;
  extraction_method: string;
  impression_lines: string[];
  abnormal_labs: string[];
  critical_flags: string[];
  text_excerpt: string;
}

export interface IntakeState {
  chief_complaint: string | null;
  age: number | null;
  biological_sex: string | null;
  duration: string | null;
  severity: number | null;
  associated_symptoms: string[] | null;
  medical_history_and_meds: string | null;
  attached_reports: AttachedReportSummary[];
  last_prompted_field?: string | null;
}

export interface ChatTurnRecord {
  role: 'user' | 'assistant' | 'system' | string;
  message: string;
  created_at: string;
}

export interface SessionSnapshot {
  session_id: string;
  status: string;
  progress_pct: number;
  intake_state: IntakeState;
  missing_fields: string[];
  turns: ChatTurnRecord[];
  triage?: TriageDecision | null;
  follow_up_prompt?: FollowUpPrompt | null;
}

export interface SpecialtyRecommendation {
  specialty: string;
  score: number;
  reason: string;
  icd10_hints: string[];
}

export interface TriageDecision {
  urgency: UrgencyLevel;
  emergency_triggered: boolean;
  matched_red_flags: string[];
  emergency_instructions: string | null;
  recommended_specialties: SpecialtyRecommendation[];
}

export interface VerifiedCitation {
  chunk_id: number;
  source_id: string;
  section_path: string;
  start_byte: number;
  end_byte: number;
  verbatim_quote: string;
  dense_score: number;
  sparse_score: number;
  fused_score: number;
}

export interface ClaimAudit {
  claim_text: string;
  passed: boolean;
  failure_reason: string | null;
  cited_chunk_ids: number[];
  lexical_overlap: number;
}

export interface VerificationReport {
  total_claims: number;
  verified_claims: number;
  rejected_claims: number;
  strictness: string;
  claim_audits: ClaimAudit[];
}

export interface VerifiedAnswer {
  status: string;
  abstention_reason: string | null;
  answer: string;
  formatted_output: string;
  response_format: string;
  citations: VerifiedCitation[];
  verification: VerificationReport;
}

export interface FollowUpPrompt {
  field: string;
  multi_select: boolean;
  options: string[];
  allow_custom: boolean;
}

export interface MedicalTurnResponse {
  session_id: string;
  status: MedicalSessionStatus;
  urgency: UrgencyLevel;
  progress_pct: number;
  missing_fields: string[];
  assistant_message: string;
  intake_state: IntakeState;
  triage: TriageDecision;
  follow_up_prompt?: FollowUpPrompt | null;
  verified_answer: VerifiedAnswer | null;
  llm_calls_used: number;
  disclaimer: string;
}

export interface ExtractedReportResponse {
  report: {
    filename: string;
    file_kind: string;
    extraction_method: string;
    extracted_text: string;
    char_count: number;
    highlights: {
      impression_lines: string[];
      abnormal_labs: string[];
      critical_flags: string[];
      recommended_specialties: SpecialtyRecommendation[];
    };
  };
  attached_to_session: boolean;
}

export interface MedicalRagHealth {
  available: boolean;
  status?: string;
  engine?: string;
  embedding_dim?: number;
  embedding_backend?: string;
  total_indexed_chunks?: number;
}

export interface MedicalRagSessionRecord {
  id: string;
  aegis_session_id: string;
  dependent_id: string | null;
  subject_label: string;
  chief_complaint: string | null;
  status: MedicalSessionStatus;
  urgency: UrgencyLevel;
  progress_pct: number;
  recommended_specialties: string[];
  last_turn_summary: string | null;
  created_at: string;
  updated_at: string;
}

export interface MatchedDoctorsResult {
  doctors: SupabaseDoctor[];
  matchedInCity: boolean;
  citySearched: string | null;
}

export function isRagUnavailableError(err: unknown): boolean {
  if (err instanceof ApiError && err.code === RAG_UNAVAILABLE_CODE) return true;
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === RAG_UNAVAILABLE_CODE) {
    return true;
  }
  return false;
}

export function validateWrittenReportFile(file: File): string | null {
  if (!file || file.size <= 0) return 'Selected report file is empty.';
  if (file.size > MAX_REPORT_BYTES) return 'Report file exceeds the 20 MB maximum size.';
  const lower = file.name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  if (!ALLOWED_REPORT_EXTS.has(ext)) {
    return 'Unsupported format. Upload written lab/radiology reports as PDF, PNG, JPG, BMP, or TIFF.';
  }
  return null;
}

function isLocalDevProxyEnabled(): boolean {
  return Boolean(import.meta.env.DEV && import.meta.env.VITE_AEGIS_LOCAL_PROXY === 'true');
}

async function getAuthHeaders(): Promise<{ accessToken: string; userId: string }> {
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token ?? '';
  const userId = data.session?.user?.id ?? '';
  return { accessToken, userId };
}

async function invokeRagEdge<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = (await supabase.functions.invoke('medical-rag', {
    body,
  })) as { data: unknown; error: unknown };

  if (error) {
    const errObj = error as { name?: string; message?: string; context?: Response };
    const status = errObj.context?.status;
    if (
      status === 503 ||
      status === 502 ||
      status === 404 ||
      errObj.name === 'FunctionsFetchError' ||
      (errObj.message ?? '').includes('Failed to send a request to the Edge Function')
    ) {
      throw new ApiError(
        RAG_UNAVAILABLE_CODE,
        'Medical RAG assistant service is currently offline or unreachable.',
      );
    }
    throw new ApiError('RAG_INVOCATION_FAILED', errObj.message || 'Medical RAG request failed.');
  }

  const record = data as Record<string, unknown> | null;
  if (record && typeof record.code === 'string' && record.code === RAG_UNAVAILABLE_CODE) {
    throw new ApiError(
      RAG_UNAVAILABLE_CODE,
      typeof record.error === 'string'
        ? record.error
        : 'Medical RAG assistant service is currently offline or unreachable.',
    );
  }
  if (record && typeof record.error === 'string') {
    throw new ApiError('RAG_ERROR', record.error);
  }
  return data as T;
}

async function fetchLocalProxyJson<T>(path: string, init?: RequestInit): Promise<T> {
  const { userId } = await getAuthHeaders();
  let res: Response;
  try {
    res = await fetch(`/api/aegis${path}`, {
      ...init,
      headers: {
        ...(userId ? { 'x-user-id': userId } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(RAG_UNAVAILABLE_CODE, 'Local AegisRAG server is offline.');
  }
  if (res.status === 503 || res.status === 502 || res.status === 504) {
    throw new ApiError(RAG_UNAVAILABLE_CODE, 'Local AegisRAG server is offline or misconfigured.');
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError('RAG_ERROR', typeof json.error === 'string' ? json.error : `HTTP ${res.status}`);
  }
  return json as T;
}

export const medicalRagService = {
  async checkHealth(): Promise<MedicalRagHealth> {
    if (isLocalDevProxyEnabled()) {
      const data = await fetchLocalProxyJson<MedicalRagHealth>('/v1/health');
      return { ...data, available: data.status === 'ok' };
    }
    return invokeRagEdge<MedicalRagHealth>({ action: 'health' });
  },

  async listSessions(): Promise<MedicalRagSessionRecord[]> {
    if (isLocalDevProxyEnabled()) {
      interface LocalSessionListItem {
        session_id: string;
        status: MedicalSessionStatus;
        chief_complaint: string | null;
        progress_pct: number;
        urgency: UrgencyLevel;
        recommended_specialties: string[];
        created_at: string;
        updated_at: string;
      }
      const items = await fetchLocalProxyJson<LocalSessionListItem[]>('/v1/medical/sessions');
      return (items ?? []).map((item) => ({
        id: item.session_id,
        aegis_session_id: item.session_id,
        dependent_id: null,
        subject_label: 'Self',
        chief_complaint: item.chief_complaint,
        status: item.status,
        urgency: item.urgency,
        progress_pct: item.progress_pct,
        recommended_specialties: item.recommended_specialties ?? [],
        last_turn_summary: null,
        created_at: item.created_at,
        updated_at: item.updated_at,
      }));
    }
    const { data, error } = await supabase
      .from('medical_rag_sessions')
      .select(
        'id, aegis_session_id, dependent_id, subject_label, chief_complaint, status, urgency, progress_pct, recommended_specialties, last_turn_summary, created_at, updated_at',
      )
      .order('updated_at', { ascending: false })
      .limit(20);
    if (error) {
      throw new ApiError('RAG_SESSIONS_LOAD_FAILED', error.message);
    }
    return (data ?? []) as MedicalRagSessionRecord[];
  },

  async startSession(input: {
    dependentId?: string | null;
    subjectLabel?: string;
    initialMessage?: string;
    intakePatch?: IntakePatch;
  }): Promise<{ session: SessionSnapshot; record: MedicalRagSessionRecord | null }> {
    if (isLocalDevProxyEnabled()) {
      const session = await fetchLocalProxyJson<SessionSnapshot>('/v1/medical/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          initial_message: input.initialMessage ?? null,
          intake_patch: input.intakePatch ?? null,
        }),
      });
      return { session, record: null };
    }
    return invokeRagEdge<{ session: SessionSnapshot; record: MedicalRagSessionRecord | null }>({
      action: 'start_session',
      dependent_id: input.dependentId ?? null,
      subject_label: input.subjectLabel ?? 'Self',
      initial_message: input.initialMessage ?? null,
      intake_patch: input.intakePatch ?? null,
    });
  },

  async getSession(sessionId: string): Promise<SessionSnapshot> {
    if (isLocalDevProxyEnabled()) {
      return fetchLocalProxyJson<SessionSnapshot>(`/v1/medical/sessions/${encodeURIComponent(sessionId)}`);
    }
    return invokeRagEdge<SessionSnapshot>({
      action: 'get_session',
      session_id: sessionId,
    });
  },

  async sendTurn(input: {
    sessionId: string;
    message: string;
    intakePatch?: IntakePatch;
    telehealthOnly?: boolean;
  }): Promise<MedicalTurnResponse> {
    if (isLocalDevProxyEnabled()) {
      return fetchLocalProxyJson<MedicalTurnResponse>(
        `/v1/medical/sessions/${encodeURIComponent(input.sessionId)}/turn`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: input.message,
            intake_patch: input.intakePatch ?? null,
            top_k: 5,
            min_dense_score: 0.35,
            min_sparse_score: 0.8,
            strictness: 'drop_ungrounded',
            telehealth_only: input.telehealthOnly ?? null,
          }),
        },
      );
    }
    return invokeRagEdge<MedicalTurnResponse>({
      action: 'send_turn',
      session_id: input.sessionId,
      message: input.message,
      intake_patch: input.intakePatch ?? null,
      top_k: 5,
      min_dense_score: 0.35,
      min_sparse_score: 0.8,
      strictness: 'drop_ungrounded',
      telehealth_only: input.telehealthOnly ?? null,
    });
  },

  async extractReport(input: { file: File; sessionId?: string | null }): Promise<ExtractedReportResponse> {
    const validationError = validateWrittenReportFile(input.file);
    if (validationError) {
      throw new ApiError('VALIDATION', validationError);
    }

    const fd = new FormData();
    fd.append('file', input.file);
    if (input.sessionId) fd.append('session_id', input.sessionId);

    const { accessToken, userId } = await getAuthHeaders();

    if (isLocalDevProxyEnabled()) {
      const res = await fetch('/api/aegis/v1/medical/reports/extract', {
        method: 'POST',
        headers: userId ? { 'x-user-id': userId } : {},
        body: fd,
      });
      if (res.status === 503 || res.status === 502) {
        throw new ApiError(RAG_UNAVAILABLE_CODE, 'Local AegisRAG server is offline.');
      }
      const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        throw new ApiError('RAG_OCR_FAILED', typeof payload.error === 'string' ? payload.error : 'OCR extraction failed.');
      }
      return payload as unknown as ExtractedReportResponse;
    }

    if (!accessToken) {
      throw new ApiError('AUTH', 'Sign in to upload and extract written medical reports.');
    }

    let res: Response;
    try {
      res = await fetch(`${env.supabaseUrl}/functions/v1/medical-rag`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          apikey: env.supabaseAnonKey,
        },
        body: fd,
      });
    } catch {
      throw new ApiError(RAG_UNAVAILABLE_CODE, 'Medical RAG service is unreachable.');
    }

    if (res.status === 503) {
      throw new ApiError(RAG_UNAVAILABLE_CODE, 'Medical RAG service is currently offline.');
    }
    const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new ApiError('RAG_OCR_FAILED', typeof payload.error === 'string' ? payload.error : 'Failed to extract report.');
    }
    return payload as unknown as ExtractedReportResponse;
  },

  async exportReport(input: {
    verifiedAnswer: VerifiedAnswer;
    format: RagExportFormat;
    title?: string;
  }): Promise<Blob> {
    const { accessToken, userId } = await getAuthHeaders();

    if (isLocalDevProxyEnabled()) {
      const res = await fetch('/api/aegis/v1/agent/export', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(userId ? { 'x-user-id': userId } : {}),
        },
        body: JSON.stringify({
          verified_answer: input.verifiedAnswer,
          format: input.format,
          title: input.title ?? 'MedSphere Pre-Visit Summary',
        }),
      });
      if (res.status === 503 || res.status === 502) {
        throw new ApiError(RAG_UNAVAILABLE_CODE, 'Local AegisRAG server is offline.');
      }
      if (!res.ok) {
        throw new ApiError('RAG_EXPORT_FAILED', 'Failed exporting pre-visit report.');
      }
      return res.blob();
    }

    if (!accessToken) {
      throw new ApiError('AUTH', 'Sign in to export pre-visit clinical summaries.');
    }

    const res = await fetch(`${env.supabaseUrl}/functions/v1/medical-rag`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        apikey: env.supabaseAnonKey,
      },
      body: JSON.stringify({
        action: 'export_report',
        verified_answer: input.verifiedAnswer,
        format: input.format,
        title: input.title ?? 'MedSphere Pre-Visit Summary',
      }),
    });

    if (res.status === 503) {
      throw new ApiError(RAG_UNAVAILABLE_CODE, 'Medical RAG service is currently offline.');
    }
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      throw new ApiError(
        'RAG_EXPORT_FAILED',
        typeof errJson.error === 'string' ? errJson.error : 'Failed exporting pre-visit report.',
      );
    }
    return res.blob();
  },

  async listAvailableCities(): Promise<string[]> {
    const { data, error } = await supabase.from('distinct_cities').select('city');
    if (error) return [];
    const cities = (data ?? [])
      .map((row) => (row && typeof row === 'object' ? String((row as { city?: unknown }).city ?? '').trim() : ''))
      .filter(Boolean);
    return Array.from(new Set(cities)).sort((a, b) => a.localeCompare(b));
  },

  async findMedsphereDoctorsForSpecialties(
    specialties: string[],
    opts: { city?: string | null; telehealthOnly?: boolean; limit?: number } = {},
  ): Promise<MatchedDoctorsResult> {
    const terms = Array.from(
      new Set(specialties.flatMap((s) => mapTriageSpecialtyToDirectoryTerms(s)).filter(Boolean)),
    ).slice(0, 6);
    const orClause = terms.map((t) => `specialty.ilike.%${t.replace(/[%_,]/g, '')}%`).join(',');
    const rawCity = (opts.city ?? '').trim();
    const citySearched = rawCity && rawCity.toLowerCase() !== 'all' ? rawCity : null;
    const limit = opts.limit ?? 6;

    const runDirectoryQuery = async (cityFilter: string | null) => {
      let q = supabase
        .from('doctor_directory')
        .select('*')
        .order('rating_avg', { ascending: false })
        .limit(limit);

      if (opts.telehealthOnly) {
        q = q.eq('video_enabled', true);
      }
      if (cityFilter) {
        q = q.ilike('city', `%${cityFilter.replace(/[%_,]/g, '')}%`);
      }
      if (orClause) {
        q = q.or(orClause);
      }

      const { data, error } = await q;
      if (error) {
        throw new ApiError('DOCTOR_MATCH_FAILED', error.message);
      }
      return (data ?? []) as SupabaseDoctor[];
    };

    if (citySearched) {
      const localDocs = await runDirectoryQuery(citySearched);
      if (localDocs.length > 0) {
        return { doctors: localDocs, matchedInCity: true, citySearched };
      }
    }

    const nationwideDocs = await runDirectoryQuery(null);
    return { doctors: nationwideDocs, matchedInCity: false, citySearched };
  },
};
