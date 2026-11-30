import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ProfileSettings from './ProfileSettings';
import { authService } from '@/services/auth.service';
import { ehrService } from '@/services/ehr.service';
import { fhirService } from '@/services/fhir.service';
import { setGlobalLocale } from '@/lib/i18n';
import type { Profile } from '@/types';

const mockToast = vi.fn();
const mockRefreshProfile = vi.fn().mockResolvedValue(undefined);
const mockMutate = vi.fn();
const mockAddDependent = vi.fn();
const mockUpdateDependent = vi.fn();
const mockDeleteDependent = vi.fn();
const mockUpdateWearableLinks = vi.fn().mockResolvedValue({});

const testProfile: Profile = {
  id: 'u1',
  role: 'citizen',
  requested_role: null,
  full_name: 'Nadia Rahman',
  phone: '+8801711111111',
  dob: '1992-05-12',
  gender: 'female',
  blood_group: 'O+',
  avatar_url: null,
  digital_health_id: 'MSH-10000010',
  address: 'Banani',
  city: 'Dhaka',
  country: 'BD',
  lat: null,
  lng: null,
  weight_kg: 60,
  height_cm: 165,
  emergency_contacts: [],
  notification_preferences: {
    sms: true,
    email: true,
    web_push: false,
    appointments: true,
    labs: true,
    refills: true,
    emergency: true,
  },
  preferred_language: 'en',
  timezone: 'Asia/Dhaka',
  mfa_enabled: false,
  onboarding_completed: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

vi.mock('@/stores/authStore', () => ({
  useAuthStore: <T,>(selector: (s: { profile: Profile; refreshProfile: () => Promise<void> }) => T) =>
    selector({ profile: testProfile, refreshProfile: mockRefreshProfile }),
}));

vi.mock('@/stores/uiStore', () => ({
  useUiStore: <T,>(selector: (s: { toast: typeof mockToast }) => T) => selector({ toast: mockToast }),
}));

vi.mock('@/hooks/queries/useProfileQueries', () => ({
  useUpdateProfile: () => ({ mutate: mockMutate }),
}));

vi.mock('@/hooks/queries/useEhrQueries', () => ({
  usePatientClinicalProfile: () => ({ data: null }),
  useUpsertPatientClinicalProfile: () => ({ mutate: vi.fn(), isPending: false }),
  useMyDependents: () => ({
    data: [
      {
        id: 'dep-1',
        guardian_id: 'u1',
        full_name: 'Ayaan Rahman',
        relation: 'child',
        dob: '2020-03-01',
        gender: 'male',
        blood_group: 'O+',
        allergies: ['Peanuts'],
        chronic_conditions: [],
        created_at: '2026-01-01T00:00:00Z',
      },
    ],
  }),
  useAddDependent: () => ({ mutate: mockAddDependent, isPending: false }),
  useUpdateDependent: () => ({ mutate: mockUpdateDependent, isPending: false }),
  useDeleteDependent: () => ({ mutate: mockDeleteDependent, isPending: false }),
  useUpdateWearableLinks: () => ({ mutateAsync: mockUpdateWearableLinks, isPending: false }),
}));

vi.mock('@/services/auth.service', () => ({
  authService: {
    listMfaFactors: vi.fn(),
    enrollTotp: vi.fn(),
    verifyEnrolledTotp: vi.fn(),
    unenrollMfa: vi.fn(),
  },
}));

vi.mock('@/services/ehr.service', () => ({
  ehrService: {
    exportPersonalHealthData: vi.fn(),
    requestAccountErasure: vi.fn(),
  },
}));

vi.mock('@/services/fhir.service', () => ({
  fhirService: {
    ingestObservation: vi.fn(),
    exportBundle: vi.fn(),
  },
}));

describe('ProfileSettings page & in-app MFA enrollment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setGlobalLocale('en');
    vi.mocked(authService.listMfaFactors).mockResolvedValue({
      data: { totp: [], phone: [], webauthn: [], all: [] },
      error: null,
    } as never);
  });

  it('enrolls TOTP via safe QR img src + manual secret and supports 2-step disable', async () => {
    vi.mocked(authService.listMfaFactors)
      .mockResolvedValueOnce({ data: { totp: [], phone: [], webauthn: [], all: [] }, error: null } as never)
      .mockResolvedValueOnce({
        data: { totp: [{ id: 'totp-1', friendly_name: 'MedSphere Authenticator', status: 'verified' }], phone: [], webauthn: [], all: [] },
        error: null,
      } as never)
      .mockResolvedValueOnce({ data: { totp: [], phone: [], webauthn: [], all: [] }, error: null } as never);

    vi.mocked(authService.enrollTotp).mockResolvedValueOnce({
      data: {
        id: 'totp-1',
        totp: { qr_code: '<svg></svg>', secret: 'JBSWY3DPEHPK3PXP' },
      },
      error: null,
    } as never);
    vi.mocked(authService.verifyEnrolledTotp).mockResolvedValueOnce({ data: {}, error: null } as never);
    vi.mocked(authService.unenrollMfa).mockResolvedValueOnce({ data: {}, error: null } as never);

    render(<ProfileSettings />);

    const enableBtn = await screen.findByRole('button', { name: 'Enable two-factor authentication' });
    fireEvent.click(enableBtn);

    const qrImg = await screen.findByAltText('Authenticator QR code');
    expect(qrImg.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('6-digit verification code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify & activate' }));

    await waitFor(() => {
      expect(authService.verifyEnrolledTotp).toHaveBeenCalledWith('totp-1', '123456');
      expect(screen.getByText('Enabled')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Disable 2FA' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm disable' }));

    await waitFor(() => {
      expect(authService.unenrollMfa).toHaveBeenCalledWith('totp-1');
    });
  });

  it('supports family dependents CRUD, notification preferences with Arabic RTL, wearable FHIR sync, and GDPR export/erasure', async () => {
    vi.mocked(fhirService.ingestObservation).mockResolvedValueOnce({ success: true, message: 'ok' });
    vi.mocked(fhirService.exportBundle).mockResolvedValueOnce({ resourceType: 'Bundle', entry: [] });
    vi.mocked(ehrService.exportPersonalHealthData).mockResolvedValueOnce({ exported_at: '2026-11-28T00:00:00Z' });
    vi.mocked(ehrService.requestAccountErasure).mockResolvedValueOnce('u1');

    if (typeof URL.createObjectURL !== 'function') {
      Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock'), writable: true });
    }
    if (typeof URL.revokeObjectURL !== 'function') {
      Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), writable: true });
    }
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    render(<ProfileSettings />);

    // Family dependent add & delete
    expect(screen.getByText('Ayaan Rahman')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Dependent Full Name'), { target: { value: 'Sara Rahman' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Dependent' }));
    expect(mockAddDependent).toHaveBeenCalledWith(
      expect.objectContaining({ full_name: 'Sara Rahman', relation: 'child' }),
      expect.any(Object),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove dependent Ayaan Rahman' }));
    expect(mockDeleteDependent).toHaveBeenCalledWith('dep-1');

    // Language switch to Arabic sets dir="rtl" and updates profile preferences
    fireEvent.change(screen.getByLabelText('Preferred Language'), { target: { value: 'ar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Preferences' }));
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(mockMutate).toHaveBeenCalledWith(
      expect.objectContaining({ preferred_language: 'ar', timezone: 'Asia/Dhaka' }),
      expect.any(Object),
    );

    // Graceful browser push fallback check
    fireEvent.click(screen.getByRole('button', { name: 'Enable Browser Push' }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toBeInTheDocument();
    });

    // Reset back to English for remaining selectors
    setGlobalLocale('en');

    // Wearable FHIR Sync
    fireEvent.change(screen.getByLabelText('Measurement Value'), { target: { value: '78' } });
    fireEvent.click(screen.getByRole('button', { name: /Sync FHIR Observation/i }));
    await waitFor(() => {
      expect(fhirService.ingestObservation).toHaveBeenCalledWith(
        expect.objectContaining({ patientId: 'u1', code: '8867-4', value: 78 }),
      );
      expect(mockUpdateWearableLinks).toHaveBeenCalled();
    });

    // GDPR JSON archive + FHIR Bundle export
    fireEvent.click(screen.getByRole('button', { name: /Download My Personal Health Archive/i }));
    await waitFor(() => expect(ehrService.exportPersonalHealthData).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /Export FHIR Bundle/i }));
    await waitFor(() => expect(fhirService.exportBundle).toHaveBeenCalled());

    // GDPR Account Erasure modal
    fireEvent.click(screen.getByRole('button', { name: /Request Account Erasure/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Reason for Erasure/i), { target: { value: 'Closing account' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Erasure Request' }));
    await waitFor(() => {
      expect(ehrService.requestAccountErasure).toHaveBeenCalledWith('Closing account');
    });

    clickSpy.mockRestore();
  });
});
