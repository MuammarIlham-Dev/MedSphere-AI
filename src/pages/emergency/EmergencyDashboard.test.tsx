import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import EmergencyDashboard from './EmergencyDashboard';
import { emergencyService } from '@/services/emergency.service';
import { emergencyAgencyService } from '@/services/emergencyAgency.service';
import type { Profile } from '@/types';

const superAdminProfile: Profile = {
  id: 'admin-1',
  role: 'super_admin',
  requested_role: null,
  full_name: 'Super Admin',
  phone: null,
  dob: null,
  gender: null,
  blood_group: null,
  avatar_url: null,
  digital_health_id: 'MSH-ADMIN001',
  address: null,
  city: null,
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

vi.mock('@/stores/authStore', () => ({
  useAuthStore: <T,>(selector: (s: { profile: Profile }) => T) =>
    selector({ profile: superAdminProfile }),
}));

vi.mock('@/stores/uiStore', () => ({
  useUiStore: <T,>(selector: (s: { toast: ReturnType<typeof vi.fn> }) => T) =>
    selector({ toast: vi.fn() }),
}));

vi.mock('@/lib/emergencyAbly', () => ({
  authorizeEmergencyAbly: vi.fn().mockResolvedValue(undefined),
  sosOperatorChannel: (city?: string | null) => `sos:operator:${city ?? 'national'}`,
  emergencyChannel: () => ({
    subscribe: vi.fn().mockResolvedValue(undefined),
    unsubscribe: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock('@/services/emergency.service', () => ({
  emergencyService: {
    listActive: vi.fn(),
    getEmergencyMedicalId: vi.fn(),
    getDispatchCandidates: vi.fn(),
    getCurrentDispatch: vi.fn(),
    listVerifiedErHospitals: vi.fn(),
    dispatchNearest: vi.fn(),
    dispatchEmergencyAmbulance: vi.fn(),
    cancelDispatch: vi.fn(),
    updateStatus: vi.fn(),
    assignEmergencyHospital: vi.fn(),
    triggerEscalation: vi.fn(),
  },
}));

vi.mock('@/services/emergencyAgency.service', () => ({
  emergencyAgencyService: {
    operatorDispatches: vi.fn(),
    dispatchRequired: vi.fn(),
    updateStatus: vi.fn(),
    resolveNonAmbulance: vi.fn(),
  },
}));

function renderDashboard() {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <EmergencyDashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('EmergencyDashboard SOS selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(emergencyService.getEmergencyMedicalId).mockResolvedValue({
      emergency_id: 'em-police-1',
      digital_health_id: 'MSH-CITIZEN1',
      full_name: 'Citizen One',
      blood_group: 'O+',
      gender: 'male',
      allergies: [],
      chronic_conditions: [],
      emergency_contacts: [],
      silent_mode: false,
      emergency_notes: null,
    });
    vi.mocked(emergencyService.listVerifiedErHospitals).mockResolvedValue([]);
    vi.mocked(emergencyService.getDispatchCandidates).mockResolvedValue([]);
    vi.mocked(emergencyAgencyService.operatorDispatches).mockResolvedValue([]);
  });

  it('does not crash when currentDispatch is an all-null composite record and skips ambulance candidates for police SOS', async () => {
    vi.mocked(emergencyService.listActive).mockResolvedValueOnce([
      {
        id: 'em-police-1',
        reporter_id: 'u-1',
        type: 'police',
        status: 'active',
        lat: 24.3745,
        lng: 88.6042,
        address: 'Shaheb Bazar, Rajshahi',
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
    ]);

    // Simulate unnormalized all-null composite row returned by PostgREST
    vi.mocked(emergencyService.getCurrentDispatch).mockResolvedValueOnce({
      id: null,
      emergency_id: null,
      ambulance_id: null,
      operator_id: null,
      driver_id: null,
      status: null,
      distance_km: null,
      offered_at: null,
      responded_at: null,
      accepted_at: null,
      declined_at: null,
      completed_at: null,
      created_at: null,
    } as never);

    renderDashboard();

    const sosButton = await screen.findByRole('button', { name: /Select SOS-EM-POL/i });
    fireEvent.click(sosButton);

    await waitFor(() => {
      expect(emergencyService.getCurrentDispatch).toHaveBeenCalledWith('em-police-1');
    });
    expect(await screen.findByRole('button', { name: 'Dispatch required services' })).toBeInTheDocument();
    expect(screen.queryByText(/Available responders/i)).not.toBeInTheDocument();
    expect(emergencyService.getDispatchCandidates).not.toHaveBeenCalled();
  });

  it('renders available ambulance responders for active medical SOS without crashing', async () => {
    vi.mocked(emergencyService.listActive).mockResolvedValueOnce([
      {
        id: 'em-med-1',
        reporter_id: 'u-2',
        type: 'medical',
        status: 'active',
        lat: 24.3745,
        lng: 88.6042,
        address: null,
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
    ]);
    vi.mocked(emergencyService.getCurrentDispatch).mockResolvedValueOnce(null);

    renderDashboard();

    const sosButton = await screen.findByRole('button', { name: /Select SOS-EM-MED/i });
    fireEvent.click(sosButton);

    await waitFor(() => {
      expect(emergencyService.getDispatchCandidates).toHaveBeenCalledWith('em-med-1');
    });
    expect(await screen.findByText(/Available responders/i)).toBeInTheDocument();
  });

  it('allows resolving a police SOS once Police completes response even if no EMS agency was dispatched', async () => {
    vi.mocked(emergencyService.listActive).mockResolvedValue([
      {
        id: 'em-police-done',
        reporter_id: 'u-1',
        type: 'police',
        status: 'on_scene',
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
    ]);
    vi.mocked(emergencyService.getCurrentDispatch).mockResolvedValueOnce(null);
    vi.mocked(emergencyAgencyService.operatorDispatches).mockResolvedValueOnce([
      {
        dispatch_id: 'disp-pol-done',
        emergency_id: 'em-police-done',
        agency_id: 'ag-pol-1',
        agency_name: 'Rajshahi Police',
        agency_type: 'police',
        status: 'completed',
        priority: 'critical',
        distance_km: 1.2,
        requested_at: '2026-12-01T06:01:00Z',
        expires_at: '2026-12-01T06:01:45Z',
        responded_at: '2026-12-01T06:01:20Z',
        assigned_member_id: 'resp-1',
        emergency_type: 'police',
        emergency_status: 'on_scene',
        emergency_lat: 24.3745,
        emergency_lng: 88.6042,
        emergency_address: 'Rajshahi',
      },
    ]);
    vi.mocked(emergencyAgencyService.resolveNonAmbulance).mockResolvedValueOnce({
      id: 'em-police-done',
      status: 'resolved',
    } as never);

    renderDashboard();

    const sosButton = await screen.findByRole('button', { name: /Select SOS-EM-POL/i });
    fireEvent.click(sosButton);

    const resolveBtn = await screen.findByRole('button', { name: /Resolve agency incident/i });
    fireEvent.click(resolveBtn);

    await waitFor(() => {
      expect(emergencyAgencyService.resolveNonAmbulance).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(emergencyAgencyService.resolveNonAmbulance).mock.calls[0]?.[0]).toBe('em-police-done');
  });

  it('does not show Resolve agency incident while a secondary agency dispatch is still active', async () => {
    vi.mocked(emergencyService.listActive).mockResolvedValueOnce([
      {
        id: 'em-police-wait',
        reporter_id: 'u-1',
        type: 'police',
        status: 'on_scene',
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
    ]);
    vi.mocked(emergencyService.getCurrentDispatch).mockResolvedValueOnce(null);
    vi.mocked(emergencyAgencyService.operatorDispatches).mockResolvedValueOnce([
      {
        dispatch_id: 'disp-pol-done',
        emergency_id: 'em-police-wait',
        agency_id: 'ag-pol-1',
        agency_name: 'Rajshahi Police',
        agency_type: 'police',
        status: 'completed',
        priority: 'critical',
        distance_km: 1.2,
        requested_at: '2026-12-01T06:01:00Z',
        expires_at: '2026-12-01T06:01:45Z',
        responded_at: '2026-12-01T06:01:20Z',
        assigned_member_id: 'resp-1',
        emergency_type: 'police',
        emergency_status: 'on_scene',
        emergency_lat: 24.3745,
        emergency_lng: 88.6042,
        emergency_address: 'Rajshahi',
      },
      {
        dispatch_id: 'disp-ems-offered',
        emergency_id: 'em-police-wait',
        agency_id: 'ag-ems-1',
        agency_name: 'Rajshahi EMS',
        agency_type: 'ems',
        status: 'offered',
        priority: 'critical',
        distance_km: 2.0,
        requested_at: '2026-12-01T06:01:00Z',
        expires_at: '2026-12-01T06:01:45Z',
        responded_at: null,
        assigned_member_id: null,
        emergency_type: 'police',
        emergency_status: 'on_scene',
        emergency_lat: 24.3745,
        emergency_lng: 88.6042,
        emergency_address: 'Rajshahi',
      },
    ]);

    renderDashboard();

    const sosButton = await screen.findByRole('button', { name: /Select SOS-EM-POL/i });
    fireEvent.click(sosButton);

    expect(await screen.findByText('Rajshahi EMS')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resolve agency incident/i })).not.toBeInTheDocument();
  });
});
