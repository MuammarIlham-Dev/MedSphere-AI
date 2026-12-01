import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { HospitalDirectory } from './HospitalDirectory';
import { DoctorCard, type SupabaseDoctor } from '@/components/hospital/DoctorCard';
import { appointmentService } from '@/services/appointment.service';
import { supabase } from '@/lib/supabase';

const mockBookMutate = vi.fn();
const mockUseDoctorSlots = vi.fn();

vi.mock('@/lib/gsap', () => ({
  useReveal: vi.fn(),
  usePageEnter: vi.fn(),
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: <T,>(selector: (s: { profile: { id: string } }) => T) => selector({ profile: { id: 'patient-1' } }),
}));

vi.mock('@/hooks/queries/useAppointmentQueries', () => ({
  useDoctorSchedules: () => ({
    isLoading: false,
    data: Array.from({ length: 7 }, (_, weekday) => ({
      id: `sched-${weekday}`,
      doctor_id: 'doc-1',
      weekday,
      start_time: '09:00:00',
      end_time: '12:00:00',
      slot_minutes: 15,
      type: 'clinic',
      is_active: true,
    })),
  }),
  useDoctorSlots: (...args: unknown[]) => mockUseDoctorSlots(...args),
  useBookAppointment: () => ({
    isPending: false,
    mutate: mockBookMutate,
  }),
}));

vi.mock('@/hooks/queries/useEhrQueries', () => ({
  useMyDependents: () => ({
    data: [
      {
        id: 'dep-1',
        guardian_id: 'patient-1',
        full_name: 'Ayaan Rahman',
        relation: 'child',
        dob: null,
        gender: null,
        blood_group: null,
        allergies: [],
        chronic_conditions: [],
        created_at: '2026-01-01T00:00:00Z',
      },
    ],
  }),
  useMyClinicalReferrals: () => ({
    data: [
      {
        id: 'ref-1',
        patient_id: 'patient-1',
        referring_doctor_id: 'doc-0',
        appointment_id: null,
        target_specialty: 'Cardiology',
        target_doctor_id: null,
        urgency: 'high',
        clinical_summary: 'Evaluate palpitations',
        status: 'open',
        booked_appointment_id: null,
        created_at: '2026-11-28T00:00:00Z',
      },
    ],
  }),
}));

vi.mock('@/services/appointment.service', () => ({
  appointmentService: {
    getDoctorPublicReviews: vi.fn(),
    attachContext: vi.fn(),
  },
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
}));

const freeDoctor: SupabaseDoctor = {
  id: 'doc-1',
  specialty: 'Cardiology',
  qualifications: ['MBBS', 'FCPS'],
  languages: ['English', 'Bengali'],
  experience_years: 10,
  consultation_fee: 0,
  clinic_enabled: true,
  video_enabled: true,
  full_name: 'Dr. Arif Karim',
  avatar_url: null,
  city: 'Dhaka',
  gender: 'male',
  phone: '+8801700000000',
  hospital_id: 'hosp-1',
  hospital_name: 'Dhaka Heart Center',
  rating_avg: 4.9,
  rating_count: 12,
  bio: 'Senior cardiologist.',
};

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

describe('HospitalDirectory, DoctorCard, and BookingModal Track 4 enhancements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseDoctorSlots.mockReturnValue({
      isLoading: false,
      isError: false,
      error: null,
      data: [{ slot_at: '2099-05-01T04:00:00Z', available: true }],
    });
    class MockIntersectionObserver {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    }
    class MockResizeObserver {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    }
    globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  });

  it('displays ৳0 accurately without 500 fallback, renders dynamic consult mode, and loads verified reviews modal', async () => {
    vi.mocked(appointmentService.getDoctorPublicReviews).mockResolvedValueOnce([
      { rating: 5, comment: 'Clear explanation', reviewer_label: 'Nadia', created_at: '2026-11-20T00:00:00Z' },
    ]);

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter>
          <DoctorCard doctor={freeDoctor} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.queryByText('500')).not.toBeInTheDocument();
    expect(screen.getByText('(Clinic & Video)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Reviews \(12\)/i }));

    await waitFor(() => {
      expect(appointmentService.getDoctorPublicReviews).toHaveBeenCalledWith('doc-1');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText('Clear explanation')).toBeInTheDocument();
      expect(screen.getByText('Nadia')).toBeInTheDocument();
    });
  });

  it('attaches dependent, referral, and pre-visit intake context right after booking completes', async () => {
    mockBookMutate.mockImplementationOnce((_input, opts) => {
      void opts?.onSuccess?.({ id: 'new-apt-1' });
    });
    vi.mocked(appointmentService.attachContext).mockResolvedValueOnce({ id: 'new-apt-1' } as never);

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/app/directory?specialty=Cardiology&referral=ref-1&triage=Chest+tightness']}>
          <DoctorCard doctor={freeDoctor} initialReferralId="ref-1" initialTriageSummary="Chest tightness" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Book Appointment' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Dependent & intake controls
    fireEvent.change(screen.getByLabelText('Booking For (Family Dependent)'), { target: { value: 'dep-1' } });
    fireEvent.change(screen.getByLabelText('Symptom Duration'), { target: { value: '4 days' } });
    fireEvent.change(screen.getByLabelText('Current Medications'), { target: { value: 'Aspirin 75mg' } });
    fireEvent.click(screen.getByLabelText(/I confirm that my allergies/i));

    // Pick slot & submit
    fireEvent.click(screen.getByRole('button', { name: /10:00 AM/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Booking' }));

    await waitFor(() => {
      expect(mockBookMutate).toHaveBeenCalled();
      expect(appointmentService.attachContext).toHaveBeenCalledWith({
        appointmentId: 'new-apt-1',
        intakeJson: {
          symptomDuration: '4 days',
          currentMedications: 'Aspirin 75mg',
          allergiesConfirmed: true,
          triageSummary: 'Chest tightness',
        },
        referralId: 'ref-1',
        dependentId: 'dep-1',
      });
    });
  });

  it('pre-populates specialty & referral context from URL query in HospitalDirectory and executes directory query', async () => {
    const rangeMock = vi.fn().mockResolvedValue({ data: [freeDoctor], error: null, count: 1 });
    const queryBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      ilike: vi.fn().mockReturnThis(),
      contains: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: rangeMock,
    };

    vi.mocked(supabase.from).mockImplementation((table: string) => {
      if (table === 'distinct_cities') {
        return { select: vi.fn().mockResolvedValue({ data: [{ city: 'Dhaka' }], error: null }) } as never;
      }
      return queryBuilder as never;
    });
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/app/directory?specialty=Cardiology&referral=ref-1']}>
          <HospitalDirectory />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByText('Specialist Referral Context Attached')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Dr. Arif Karim')).toBeInTheDocument();
    });
    expect(queryBuilder.ilike).toHaveBeenCalledWith('specialty', '%Cardiology%');

    // Expose consultation type & language filter controls
    expect(screen.getByLabelText('Filter by consultation type')).toBeInTheDocument();
    expect(screen.getByLabelText('Filter by language')).toBeInTheDocument();
  });

  it('shows slot error alert instead of unavailable message and avoids double Dr. prefix', () => {
    mockUseDoctorSlots.mockReturnValue({
      isLoading: false,
      isError: true,
      error: new Error('authentication required'),
      data: undefined,
    });

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter>
          <DoctorCard doctor={{ ...freeDoctor, full_name: 'Prof. Dr. Shirin Hasan' }} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Book Appointment' }));
    expect(screen.getByText('with Prof. Dr. Shirin Hasan')).toBeInTheDocument();
    expect(screen.queryByText(/Dr\. Prof\. Dr\./)).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to load live appointment slots');
    expect(screen.getByRole('alert')).toHaveTextContent('authentication required');
    expect(screen.queryByText(/Doctor is not available for/i)).not.toBeInTheDocument();
  });

  it('uses gender-matched default avatars when missing and falls back cleanly on broken avatar URLs', () => {
    const client = createTestClient();
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <DoctorCard doctor={{ ...freeDoctor, gender: 'female', avatar_url: null, full_name: 'Dr. Nusrat Jahan' }} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByAltText('Dr. Nusrat Jahan')).toHaveAttribute('src', '/avatars/doctor_female.jpg');

    rerender(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <DoctorCard doctor={{ ...freeDoctor, gender: 'male', avatar_url: '' }} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByAltText('Dr. Arif Karim')).toHaveAttribute('src', '/avatars/doctor_male.jpg');

    rerender(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <DoctorCard doctor={{ ...freeDoctor, gender: 'male', avatar_url: '/avatars/missing.jpg' }} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const img = screen.getByAltText('Dr. Arif Karim');
    expect(img).toHaveAttribute('src', '/avatars/missing.jpg');

    fireEvent.error(img);
    expect(screen.getByAltText('Dr. Arif Karim')).toHaveAttribute('src', '/avatars/doctor_male.jpg');

    fireEvent.error(screen.getByAltText('Dr. Arif Karim'));
    expect(screen.getByAltText('Dr. Arif Karim')).toHaveAttribute('src', '/doctor-avatar.jpg');

    fireEvent.error(screen.getByAltText('Dr. Arif Karim'));
    expect(screen.queryByAltText('Dr. Arif Karim')).not.toBeInTheDocument();
    expect(screen.getByText('AK')).toBeInTheDocument();
  });
});
