import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CitizenDashboard from './CitizenDashboard';
import type { Profile } from '@/types';
import type { BloodBroadcast, BloodDonorStatus } from '@/types/bloodNetwork';

const otherGenderProfile: Profile = {
  id: 'u1',
  role: 'citizen',
  requested_role: null,
  full_name: 'Samira Khan',
  phone: '+8801711000000',
  dob: '1995-01-01',
  gender: 'other',
  blood_group: 'B+',
  avatar_url: null,
  digital_health_id: 'MSH-20000001',
  address: null,
  city: 'Dhaka',
  country: 'BD',
  lat: null,
  lng: null,
  weight_kg: 68,
  height_cm: 170,
  emergency_contacts: [],
  mfa_enabled: false,
  onboarding_completed: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const mockUseDonorProfile = vi.fn<() => { data: BloodDonorStatus | null }>(() => ({ data: null }));
const mockSaveMutate = vi.fn();
const mockUseDonorBloodBroadcasts = vi.fn<() => { data: BloodBroadcast[] }>(() => ({ data: [] }));
const mockRespondMutate = vi.fn();

vi.mock('@/lib/gsap', () => ({
  useReveal: vi.fn(),
  usePageEnter: vi.fn(),
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: <T,>(selector: (s: { profile: Profile }) => T) => selector({ profile: otherGenderProfile }),
}));

vi.mock('@/hooks/queries/useAppointmentQueries', () => ({
  useMyAppointments: () => ({ data: [], isLoading: false }),
}));

vi.mock('@/hooks/queries/useEhrQueries', () => ({
  useMyPrescriptions: () => ({ data: [] }),
  useMyMedicalRecords: () => ({ data: [] }),
  useMyLabReports: () => ({ data: [] }),
}));

vi.mock('@/hooks/queries/useBloodQueries', () => ({
  useDonorProfile: () => mockUseDonorProfile(),
  useRegisterDonor: () => ({ mutate: mockSaveMutate, isPending: false }),
}));

vi.mock('@/hooks/queries/useBloodBroadcastQueries', () => ({
  useDonorBloodBroadcasts: () => mockUseDonorBloodBroadcasts(),
  useMyBloodBroadcastResponses: () => ({ data: [] }),
  useRespondToBloodBroadcast: () => ({ mutate: mockRespondMutate, isPending: false }),
  useWithdrawBloodBroadcastResponse: () => ({ mutate: vi.fn(), isPending: false }),
}));

describe('CitizenDashboard Track 4 metrics & shortcuts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseDonorProfile.mockReturnValue({ data: null });
    mockUseDonorBloodBroadcasts.mockReturnValue({ data: [] });
  });

  it('computes neutral Mifflin-St Jeor BMR/TDEE for gender=other and renders Care Shortcuts', () => {
    render(
      <MemoryRouter>
        <CitizenDashboard />
      </MemoryRouter>,
    );

    expect(screen.queryByText('Incomplete Profile')).not.toBeInTheDocument();
    expect(screen.queryByText('AI Health Assistant')).not.toBeInTheDocument();
    expect(screen.queryByText('AI Symptom Checker')).not.toBeInTheDocument();
    expect(screen.queryByText('Emergency SOS')).not.toBeInTheDocument();
    expect(screen.queryByText('Organ Donor')).not.toBeInTheDocument();
    expect(screen.getByText(/Neutral Mifflin-St Jeor estimate/)).toBeInTheDocument();
    expect(screen.getByText('BMI (Body Mass Index)')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Care Messages/i })).toHaveAttribute('href', '/app/messages');
    expect(screen.getByRole('link', { name: /Diagnostics & Home Labs/i })).toHaveAttribute('href', '/app/records#diagnostics');
    expect(screen.getByRole('link', { name: /Family & Dependents/i })).toHaveAttribute('href', '/app/profile#dependents');
  });

  it('allows one-time last donation date and hospital privacy opt-in configuration on dashboard', () => {
    render(
      <MemoryRouter>
        <CitizenDashboard />
      </MemoryRouter>,
    );

    expect(screen.getByText('Blood Donor Eligibility & 4-Month Timer')).toBeInTheDocument();

    const dateInput = screen.getByLabelText(/Last donation date/i);
    fireEvent.change(dateInput, { target: { value: '2026-10-01' } });

    const shareNameCheckbox = screen.getByLabelText(/Show my full name to hospitals/i);
    fireEvent.click(shareNameCheckbox);

    fireEvent.click(screen.getByRole('button', { name: /Join blood network/i }));

    expect(mockSaveMutate).toHaveBeenCalledWith({
      blood_group: 'B+',
      is_available: true,
      last_donation_at: '2026-10-01',
      share_name_with_hospitals: true,
      share_phone_with_hospitals: false,
    });
  });

  it('shows 4-month countdown and locks last donation input once recorded', () => {
    const oneMonthAgo = new Date();
    oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
    const isoDate = `${oneMonthAgo.getFullYear()}-${String(oneMonthAgo.getMonth() + 1).padStart(2, '0')}-${String(oneMonthAgo.getDate()).padStart(2, '0')}`;

    mockUseDonorProfile.mockReturnValue({
      data: {
        id: 'd1',
        profile_id: 'u1',
        blood_group: 'B+',
        last_donation_at: isoDate,
        donation_count: 1,
        is_eligible: false,
        is_available: true,
        share_name_with_hospitals: false,
        share_phone_with_hospitals: false,
      },
    });

    render(
      <MemoryRouter>
        <CitizenDashboard />
      </MemoryRouter>,
    );

    expect(screen.getByText('4-MONTH COOLDOWN')).toBeInTheDocument();
    expect(screen.getByTestId('donor-countdown')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Last donation date/i)).not.toBeInTheDocument();
  });

  it('blinks red on Blood Donation KPI card during emergency broadcast and opens details modal on click', () => {
    mockUseDonorProfile.mockReturnValue({
      data: {
        id: 'd1',
        profile_id: 'u1',
        blood_group: 'O+',
        last_donation_at: '2025-01-01',
        donation_count: 1,
        is_eligible: true,
        is_available: true,
        share_name_with_hospitals: false,
        share_phone_with_hospitals: false,
      },
    });
    mockUseDonorBloodBroadcasts.mockReturnValue({
      data: [
        {
          request_id: 'req-emg-1',
          hospital_id: 'h1',
          hospital_name: 'Dhaka Medical Center',
          hospital_city: 'Dhaka',
          hospital_address: 'Secretariat Rd',
          hospital_lat: 23.725,
          hospital_lng: 90.397,
          blood_group: 'O+',
          units: 2,
          urgency: 'critical',
          broadcast_mode: 'emergency',
          emergency_reason: 'Pregnancy / Maternity',
          needed_by: new Date(Date.now() + 3600_000).toISOString(),
          broadcast_expires_at: new Date(Date.now() + 3600_000).toISOString(),
          donor_target_count: 5,
          response_count: 1,
          distance_km: 2.1,
        },
      ],
    });

    render(
      <MemoryRouter>
        <CitizenDashboard />
      </MemoryRouter>,
    );

    const kpiButton = screen.getByRole('button', { name: /Emergency blood alert/i });
    expect(kpiButton.className).toContain('emergency-blood-pulse');

    fireEvent.click(kpiButton);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Dhaka Medical Center')).toBeInTheDocument();
    expect(screen.getByText('Pregnancy / Maternity')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /I can respond now/i }));
    expect(mockRespondMutate).toHaveBeenCalledWith('req-emg-1');
  });
});
