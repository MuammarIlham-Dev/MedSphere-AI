import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  isRagUnavailableError,
  medicalRagService,
  RAG_UNAVAILABLE_CODE,
  validateWrittenReportFile,
} from './medicalRag.service';
import { supabase } from '@/lib/supabase';
import { ApiError } from '@/lib/api';

const mockOrder = vi.fn();
const mockSelect = vi.fn();
const mockLimit = vi.fn();
const mockEq = vi.fn();
const mockIlike = vi.fn();
const mockOr = vi.fn();

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: { access_token: 'jwt-token', user: { id: 'user-1' } } },
      })),
    },
    functions: {
      invoke: vi.fn(),
    },
    from: vi.fn(() => ({
      select: mockSelect,
    })),
  },
}));

describe('medicalRag.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLimit.mockResolvedValue({ data: [], error: null });
    mockOrder.mockReturnValue({ limit: mockLimit });
    mockSelect.mockReturnValue({ order: mockOrder });
  });

  it('validates written report files and rejects unsupported extensions or oversized files', () => {
    const valid = new File(['abc'], 'cbc_panel.pdf', { type: 'application/pdf' });
    expect(validateWrittenReportFile(valid)).toBeNull();

    const empty = new File([], 'empty.pdf', { type: 'application/pdf' });
    expect(validateWrittenReportFile(empty)).toContain('empty');

    const dicom = new File(['pixels'], 'chest.dcm', { type: 'application/dicom' });
    expect(validateWrittenReportFile(dicom)).toContain('Unsupported format');
  });

  it('classifies RAG_UNAVAILABLE errors accurately', () => {
    expect(isRagUnavailableError(new ApiError(RAG_UNAVAILABLE_CODE, 'offline'))).toBe(true);
    expect(isRagUnavailableError(new ApiError('OTHER', 'nope'))).toBe(false);
    expect(isRagUnavailableError(null)).toBe(false);
  });

  it('invokes medical-rag Edge Function for health, startSession, getSession, and sendTurn', async () => {
    vi.mocked(supabase.functions.invoke)
      .mockResolvedValueOnce({ data: { available: true, status: 'ok', total_indexed_chunks: 120 }, error: null })
      .mockResolvedValueOnce({
        data: { session: { session_id: 'med_1', status: 'ACTIVE', progress_pct: 14, intake_state: {}, missing_fields: ['age'], turns: [] }, record: null },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { session_id: 'med_1', status: 'ACTIVE', progress_pct: 14, intake_state: {}, missing_fields: ['age'], turns: [] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { session_id: 'med_1', status: 'NEEDS_INTAKE', progress_pct: 40, missing_fields: ['duration'] },
        error: null,
      });

    const health = await medicalRagService.checkHealth();
    expect(health.available).toBe(true);
    expect(health.total_indexed_chunks).toBe(120);

    const started = await medicalRagService.startSession({ dependentId: 'dep-1', subjectLabel: 'Child' });
    expect(started.session.session_id).toBe('med_1');

    const fetched = await medicalRagService.getSession('med_1');
    expect(fetched.session_id).toBe('med_1');

    const turn = await medicalRagService.sendTurn({ sessionId: 'med_1', message: 'Fever 101F' });
    expect(turn.status).toBe('NEEDS_INTAKE');
  });

  it('throws RAG_UNAVAILABLE when Edge proxy returns 503 or RAG_UNAVAILABLE payload', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
      data: { error: 'Offline', code: 'RAG_UNAVAILABLE' },
      error: null,
    });

    await expect(medicalRagService.checkHealth()).rejects.toMatchObject({ code: RAG_UNAVAILABLE_CODE });

    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
      data: null,
      error: { message: 'Service Unavailable', context: { status: 503 } },
    });

    await expect(medicalRagService.startSession({})).rejects.toMatchObject({ code: RAG_UNAVAILABLE_CODE });
  });

  it('lists saved sessions and matches live MedSphere doctors by city with nationwide fallback', async () => {
    const mockRajshahiDoctors = [
      { id: 'doc-1', specialty: 'Endocrinology & Diabetes', full_name: 'Dr. Rahman', city: 'Rajshahi' },
    ];
    mockOr.mockResolvedValueOnce({ data: mockRajshahiDoctors, error: null });
    mockIlike.mockReturnValueOnce({ or: mockOr });
    mockEq.mockReturnValueOnce({ ilike: mockIlike, or: mockOr });
    const limitWithFilters = vi.fn(() => ({ eq: mockEq, ilike: mockIlike, or: mockOr }));
    mockOrder.mockReturnValueOnce({ limit: limitWithFilters });
    mockSelect.mockReturnValueOnce({ order: mockOrder });

    const matched = await medicalRagService.findMedsphereDoctorsForSpecialties(['Endocrinology'], {
      city: 'Rajshahi',
      telehealthOnly: true,
      limit: 4,
    });
    expect(matched).toEqual({
      doctors: mockRajshahiDoctors,
      matchedInCity: true,
      citySearched: 'Rajshahi',
    });

    // City miss falls back to nationwide doctors
    const mockDhakaFallback = [{ id: 'doc-2', specialty: 'Cardiology', full_name: 'Dr. Karim', city: 'Dhaka' }];
    mockOr
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: mockDhakaFallback, error: null });
    mockIlike.mockReturnValueOnce({ or: mockOr });
    const limitFallback = vi.fn(() => ({ ilike: mockIlike, or: mockOr }));
    mockOrder.mockReturnValue({ limit: limitFallback });
    mockSelect.mockReturnValue({ order: mockOrder });

    const fallback = await medicalRagService.findMedsphereDoctorsForSpecialties(['Cardiology'], {
      city: 'Barishal',
    });
    expect(fallback).toEqual({
      doctors: mockDhakaFallback,
      matchedInCity: false,
      citySearched: 'Barishal',
    });

    const mockSessions = [{ id: 'row-1', aegis_session_id: 'med_1', subject_label: 'Self' }];
    mockLimit.mockResolvedValueOnce({ data: mockSessions, error: null });
    mockOrder.mockReturnValueOnce({ limit: mockLimit });
    mockSelect.mockReturnValueOnce({ order: mockOrder });

    const sessions = await medicalRagService.listSessions();
    expect(sessions).toEqual(mockSessions);
  });

  it('uploads multipart report OCR and exports pre-visit PDF via authenticated Edge fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ report: { filename: 'lab.pdf', char_count: 40 }, attached_to_session: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        }),
      );

    const file = new File(['pdf-bytes'], 'lab.pdf', { type: 'application/pdf' });
    const ocr = await medicalRagService.extractReport({ file, sessionId: 'med_1' });
    expect(ocr.attached_to_session).toBe(true);

    const blob = await medicalRagService.exportReport({
      verifiedAnswer: {
        status: 'ANSWERED',
        abstention_reason: null,
        answer: 'Grounded summary',
        formatted_output: 'Grounded summary',
        response_format: 'markdown',
        citations: [],
        verification: { total_claims: 1, verified_claims: 1, rejected_claims: 0, strictness: 'drop_ungrounded', claim_audits: [] },
      },
      format: 'pdf',
    });
    expect(blob.size).toBeGreaterThan(0);
    fetchSpy.mockRestore();
  });
});
