import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import EmergencySOS from './EmergencySOS';
import type { Profile } from '@/types';

const citizenProfile: Profile = {
  id: 'u-1',
  role: 'citizen',
  requested_role: null,
  full_name: 'Galib Hasan',
  phone: null,
  dob: null,
  gender: 'male',
  blood_group: 'O+',
  avatar_url: null,
  digital_health_id: 'MSH-CITIZEN1',
  address: null,
  city: 'Rajshahi',
  country: 'BD',
  lat: null,
  lng: null,
  weight_kg: null,
  height_cm: null,
  emergency_contacts: [],
  mfa_enabled: false,
  onboarding_completed: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const mockUseActiveEmergency = vi.fn();
const mockUseMyEmergencyAgencyResponse = vi.fn();

vi.mock('@/stores/authStore', () => ({
  useAuthStore: <T,>(selector: (s: { profile: Profile; status: string }) => T) =>
    selector({ profile: citizenProfile, status: 'authenticated' }),
}));

vi.mock('@/stores/uiStore', () => ({
  useUiStore: <T,>(selector: (s: { toast: ReturnType<typeof vi.fn> }) => T) =>
    selector({ toast: vi.fn() }),
}));

vi.mock('@/lib/offlineMedicalId', () => ({
  clearOfflineMedicalId: vi.fn(),
  loadOfflineMedicalId: vi.fn(() => null),
  saveOfflineMedicalId: vi.fn(() => null),
}));

vi.mock('@/hooks/queries/useEhrQueries', () => ({
  usePatientClinicalProfile: () => ({ data: null }),
}));

vi.mock('@/hooks/queries/useEmergencyQueries', () => ({
  useSOS: () => ({ mutate: vi.fn(), isPending: false }),
  useActiveEmergency: () => mockUseActiveEmergency(),
  useAmbulanceTrack: () => null,
  useCancelMyEmergency: () => ({ mutate: vi.fn(), isPending: false }),
  useSetEmergencySilentMode: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('@/hooks/queries/useEmergencyAgencyQueries', () => ({
  useMyEmergencyAgencyResponse: () => mockUseMyEmergencyAgencyResponse(),
}));

describe('EmergencySOS status sync and accidental cancel guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseActiveEmergency.mockReturnValue({
      data: {
        id: 'em-police-1',
        reporter_id: 'u-1',
        type: 'police',
        status: 'active',
        lat: 24.3745,
        lng: 88.6042,
        address: 'Rajshahi',
        city: 'Rajshahi',
        assigned_ambulance_id: null,
        assigned_hospital_id: null,
        silent_mode: false,
        emergency_notes: null,
        log: [],
        created_at: '2026-12-01T06:00:00Z',
        updated_at: '2026-12-01T06:00:00Z',
        resolved_at: null,
      },
    });
  });

  it('hides Cancel Accidental SOS and advances non-ambulance stepper when Police is on_scene', () => {
    mockUseMyEmergencyAgencyResponse.mockReturnValue({
      data: [
        {
          dispatch_id: 'disp-pol-1',
          agency_name: 'Rajshahi Police',
          agency_type: 'police',
          status: 'on_scene',
          requested_at: '2026-12-01T06:01:00Z',
          responded_at: '2026-12-01T06:01:20Z',
        },
      ],
    });

    render(
      <MemoryRouter>
        <EmergencySOS />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('button', { name: /Cancel Accidental SOS/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Transporting/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Arrived$/i)).not.toBeInTheDocument();

    const stepper = screen.getByRole('list', { name: 'Emergency response steps' });
    const stepItems = within(stepper).getAllByRole('listitem');
    expect(stepItems).toHaveLength(4);
    expect(stepItems[0]).toHaveAttribute('data-step-complete', 'true');
    expect(stepItems[1]).toHaveAttribute('data-step-complete', 'true');
    expect(stepItems[2]).toHaveAttribute('data-step-complete', 'true');
    expect(stepItems[3]).toHaveAttribute('data-step-complete', 'false');
  });

  it('shows Cancel Accidental SOS when no agency has acknowledged yet', () => {
    mockUseMyEmergencyAgencyResponse.mockReturnValue({
      data: [
        {
          dispatch_id: 'disp-pol-1',
          agency_name: 'Rajshahi Police',
          agency_type: 'police',
          status: 'offered',
          requested_at: '2026-12-01T06:01:00Z',
          responded_at: null,
        },
      ],
    });

    render(
      <MemoryRouter>
        <EmergencySOS />
      </MemoryRouter>,
    );

    expect(screen.getByRole('button', { name: /Cancel Accidental SOS/i })).toBeInTheDocument();
    const stepper = screen.getByRole('list', { name: 'Emergency response steps' });
    const stepItems = within(stepper).getAllByRole('listitem');
    expect(stepItems).toHaveLength(4);
    expect(stepItems[0]).toHaveAttribute('data-step-complete', 'true');
    expect(stepItems[1]).toHaveAttribute('data-step-complete', 'false');
  });
});
