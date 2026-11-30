import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MedicalAiAssistant from './MedicalAiAssistant';
import { ApiError } from '@/lib/api';
import { RAG_UNAVAILABLE_CODE } from '@/services/medicalRag.service';

const mockStartMutate = vi.fn();
const mockTurnMutate = vi.fn();
const mockExtractMutate = vi.fn();
const mockUpdateProfileMutate = vi.fn();
const mockHealthState = {
  isLoading: false,
  isSuccess: true,
  isError: false,
  error: null as unknown,
  data: { available: true, status: 'ok', total_indexed_chunks: 450 } as unknown,
};

vi.mock('@/lib/gsap', () => ({
  useReveal: vi.fn(),
  usePageEnter: vi.fn(),
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: <T,>(selector: (s: { profile: Record<string, unknown> }) => T) =>
    selector({
      profile: {
        id: 'u1',
        full_name: 'Samira Khan',
        dob: '1994-03-15',
        gender: 'female',
        city: 'Rajshahi',
        role: 'citizen',
      },
    }),
}));

vi.mock('@/hooks/queries/useProfileQueries', () => ({
  useUpdateProfile: () => ({ mutate: mockUpdateProfileMutate, isPending: false }),
}));

vi.mock('@/hooks/queries/useEhrQueries', () => ({
  useMyDependents: () => ({
    data: [
      {
        id: 'dep-1',
        guardian_id: 'u1',
        full_name: 'Ayan Khan',
        relation: 'child',
        dob: '2020-05-01',
        gender: 'male',
        blood_group: 'O+',
        allergies: ['Penicillin'],
        chronic_conditions: ['Asthma'],
        created_at: '2026-01-01T00:00:00Z',
      },
    ],
  }),
  useMyClinicalReferrals: () => ({ data: [] }),
}));

vi.mock('@/hooks/queries/useMedicalRagQueries', () => ({
  useMedicalRagHealth: () => mockHealthState,
  useAvailableCities: () => ({ data: ['Dhaka', 'Rajshahi', 'Sylhet'] }),
  useMedicalRagSessions: () => ({
    isLoading: false,
    data: [
      {
        id: 'med_prev',
        aegis_session_id: 'med_prev',
        dependent_id: null,
        subject_label: 'Self',
        chief_complaint: 'Mild knee soreness',
        status: 'TRIAGE_COMPLETE',
        urgency: 'routine',
        progress_pct: 100,
        recommended_specialties: ['Orthopedics'],
        last_turn_summary: null,
        created_at: '2026-11-28T10:00:00Z',
        updated_at: '2026-11-28T10:05:00Z',
      },
    ],
  }),
  useStartMedicalSession: () => ({ mutateAsync: mockStartMutate, isPending: false }),
  useSendMedicalTurn: () => ({ mutateAsync: mockTurnMutate, isPending: false }),
  useExtractMedicalReport: () => ({ mutateAsync: mockExtractMutate, isPending: false }),
  useMatchedMedsphereDoctors: () => ({
    isLoading: false,
    data: {
      matchedInCity: true,
      citySearched: 'Rajshahi',
      doctors: [
        {
          id: 'doc-1',
          specialty: 'Dermatology',
          qualifications: ['MBBS', 'DDV'],
          experience_years: 9,
          consultation_fee: 900,
          video_enabled: true,
          clinic_enabled: true,
          full_name: 'Dr. Farhana Rahman',
          avatar_url: null,
          city: 'Rajshahi',
          gender: 'female',
          phone: null,
          hospital_name: 'Rajshahi Skin & Medical Center',
          rating_avg: 4.9,
          rating_count: 28,
          bio: 'Dermatologist',
        },
      ],
    },
  }),
}));

vi.mock('@/components/hospital/BookingModal', () => ({
  BookingModal: ({ isOpen, doctor }: { isOpen: boolean; doctor: { full_name: string } }) =>
    isOpen ? <div data-testid="mock-booking-modal">Booking {doctor.full_name}</div> : null,
}));

describe('MedicalAiAssistant (Citizen ChatGPT-style UX)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHealthState.isError = false;
    mockHealthState.isSuccess = true;
    mockHealthState.error = null;
    mockHealthState.data = { available: true, status: 'ok', total_indexed_chunks: 450 };
  });

  it('renders citizen-friendly home, forwards profile demographics, handles multi-choice follow-ups, and shows doctors below composer', async () => {
    mockStartMutate.mockResolvedValueOnce({
      session: { session_id: 'med_101', status: 'ACTIVE', progress_pct: 42, intake_state: {}, missing_fields: [], turns: [] },
      record: null,
    });
    mockTurnMutate
      .mockResolvedValueOnce({
        session_id: 'med_101',
        status: 'NEEDS_INTAKE',
        urgency: 'routine',
        progress_pct: 71,
        missing_fields: ['associated_symptoms', 'medical_history_and_meds'],
        assistant_message: 'Are you experiencing any associated symptoms?',
        intake_state: { chief_complaint: 'Scalp itching', age: 32, biological_sex: 'female', attached_reports: [] },
        triage: {
          urgency: 'routine',
          emergency_triggered: false,
          matched_red_flags: [],
          emergency_instructions: null,
          recommended_specialties: [{ specialty: 'Dermatology', score: 30, reason: 'Scalp symptoms', icd10_hints: ['L20 Dermatitis'] }],
        },
        follow_up_prompt: {
          field: 'associated_symptoms',
          multi_select: true,
          options: ['Flaking or dandruff', 'Redness or swelling', 'Hair thinning or sores', 'None of these'],
          allow_custom: true,
        },
        verified_answer: null,
        llm_calls_used: 0,
        disclaimer: 'For general guidance only',
      })
      .mockResolvedValueOnce({
        session_id: 'med_101',
        status: 'TRIAGE_COMPLETE',
        urgency: 'routine',
        progress_pct: 100,
        missing_fields: [],
        assistant_message: 'Scalp itching with flaking often reflects mild seborrheic dermatitis.',
        intake_state: {
          chief_complaint: 'Scalp itching',
          duration: '2-3 days',
          medical_history_and_meds: 'None / No known conditions',
          attached_reports: [],
        },
        triage: {
          urgency: 'routine',
          emergency_triggered: false,
          matched_red_flags: [],
          emergency_instructions: null,
          recommended_specialties: [{ specialty: 'Dermatology', score: 30, reason: 'Scalp symptoms', icd10_hints: ['L20 Dermatitis'] }],
        },
        follow_up_prompt: null,
        verified_answer: null,
        llm_calls_used: 1,
        disclaimer: 'For general guidance only',
      });

    render(
      <MemoryRouter>
        <MedicalAiAssistant />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'AI Health Assistant' })).toBeInTheDocument();
    expect(screen.getByText('Previous Chats')).toBeInTheDocument();
    expect(screen.getByText('Mild knee soreness')).toBeInTheDocument();
    // Technical RAG jargon must not appear in citizen UX
    expect(screen.queryByText(/PubMedBERT/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Hallucination/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/BM25/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Start New Chat/i }));

    expect(screen.getByRole('button', { name: /Voice input/i })).toBeInTheDocument();
    expect(screen.getByText(/not a certified doctor/i)).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Describe your symptoms/i), {
      target: { value: 'im facing etching in my sculp' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(mockStartMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          intakePatch: expect.objectContaining({ age: 32, biological_sex: 'female' }),
        }),
      );
    });

    expect(await screen.findByRole('button', { name: 'Flaking or dandruff' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'None of these' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Flaking or dandruff' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText(/seborrheic dermatitis/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Recommended Doctors/i })).toBeInTheDocument();
    expect(screen.getByText('Exact match in Rajshahi')).toBeInTheDocument();
    expect(screen.getByText('Dr. Farhana Rahman')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Book Appointment/i }));
    expect(screen.getByTestId('mock-booking-modal')).toHaveTextContent('Dr. Farhana Rahman');
  });

  it('surfaces Bangladesh 999 emergency escalation banner when red flags trigger', async () => {
    mockStartMutate.mockResolvedValueOnce({
      session: { session_id: 'med_er', status: 'ACTIVE', progress_pct: 42, intake_state: {}, missing_fields: [], turns: [] },
      record: null,
    });
    mockTurnMutate.mockResolvedValueOnce({
      session_id: 'med_er',
      status: 'EMERGENCY_ESCALATION',
      urgency: 'emergency',
      progress_pct: 57,
      missing_fields: ['duration'],
      assistant_message: 'Call 999 immediately.',
      intake_state: { chief_complaint: 'Chest pain', attached_reports: [] },
      triage: {
        urgency: 'emergency',
        emergency_triggered: true,
        matched_red_flags: ['Acute chest pain'],
        emergency_instructions: 'Call 999 immediately.',
        recommended_specialties: [{ specialty: 'Cardiology', score: 90, reason: 'Chest symptoms', icd10_hints: ['I20'] }],
      },
      follow_up_prompt: null,
      verified_answer: null,
      llm_calls_used: 0,
      disclaimer: 'For general guidance only',
    });

    render(
      <MemoryRouter>
        <MedicalAiAssistant />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Start New Chat/i }));
    fireEvent.change(screen.getByPlaceholderText(/Describe your symptoms/i), {
      target: { value: 'Severe chest tightness spreading to left arm' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('Immediate Emergency Attention Recommended')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Call 999 Now/i })).toHaveAttribute('href', 'tel:999');
    expect(screen.getByRole('link', { name: /Open Emergency SOS/i })).toHaveAttribute('href', '/app/emergency');
  });

  it('fails closed with Bangladesh 999 and disables Start New Chat when engine is offline', () => {
    mockHealthState.isSuccess = false;
    mockHealthState.isError = true;
    mockHealthState.error = new ApiError(RAG_UNAVAILABLE_CODE, 'Offline');
    mockHealthState.data = undefined;

    render(
      <MemoryRouter>
        <MedicalAiAssistant />
      </MemoryRouter>,
    );

    expect(screen.getByText('AI Health Assistant Unavailable')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Call 999/i })).toHaveAttribute('href', 'tel:999');
    expect(screen.getByRole('button', { name: /Start New Chat/i })).toBeDisabled();
  });
});
