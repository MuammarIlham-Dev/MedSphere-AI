import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import OrganDashboard from './OrganDashboard';
import type { Role } from '@/types';

let currentRoles: Role[] = ['citizen'];
const mockRegisterRecipient = vi.fn();
const mockReviewMatch = vi.fn();
const mockRunMatching = vi.fn();
const mockCreateSchedule = vi.fn();
const mockUpdateTransit = vi.fn();

const VERIFIED_HOSPITAL_ID = '11111111-1111-4111-8111-111111111111';

vi.mock('@/stores/authStore', () => ({
  useAuthStore: () => ({
    hasRole: (...allowed: Role[]) => allowed.some((r) => currentRoles.includes(r)),
  }),
}));

vi.mock('@/hooks/queries/useOrganQueries', () => ({
  useOrganMatches: () => ({
    data: [
      {
        id: 'match-1',
        organ: 'kidney',
        donor_name: 'Donor One',
        recipient_name: 'Recipient One',
        blood_compatible: true,
        hla_score: 30,
        distance_km: 12,
        recipient_priority: 8,
        compatibility_score: 88,
        status: 'proposed',
      },
      {
        id: 'match-2',
        organ: 'liver',
        donor_name: 'Donor Two',
        recipient_name: 'Recipient Two',
        blood_compatible: true,
        hla_score: 24,
        distance_km: 5,
        recipient_priority: 10,
        recipient_meld_score: 29,
        recipient_hospital_id: VERIFIED_HOSPITAL_ID,
        compatibility_score: 91,
        status: 'accepted',
        transit_stage: 'procured',
        procured_at: new Date().toISOString(),
        cold_ischemia_limit_hours: 12,
      },
    ],
    isLoading: false,
  }),
  useOrganStats: () => ({
    data: { donors: 1, waiting: 2, proposed: 1, accepted: 1, transplanted: 0, byOrgan: [{ organ: 'kidney', waiting: 2 }] },
  }),
  useOrganDonors: () => ({
    data: [
      {
        id: 'donor-1',
        full_name: 'Donor One',
        blood_group: 'O+',
        organs: ['kidney'],
        city: 'Dhaka',
        consent: 'granted',
        consent_file_id: null,
      },
    ],
  }),
  useTransplantSchedules: () => ({ data: [] }),
  useVerifiedHospitals: () => ({
    data: [{ id: VERIFIED_HOSPITAL_ID, name: 'Dhaka Medical College Hospital', city: 'Dhaka' }],
    isLoading: false,
  }),
  useReviewMatch: () => ({ mutate: mockReviewMatch, isPending: false }),
  useRunMatching: () => ({ mutate: mockRunMatching, isPending: false }),
  useGrantDonorConsent: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateTransplantSchedule: () => ({ mutate: mockCreateSchedule, isPending: false }),
  useUpdateTransplantSchedule: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateOrganTransit: () => ({ mutate: mockUpdateTransit, isPending: false }),
  useRegisterDonor: () => ({ mutate: vi.fn(), isPending: false }),
  useRegisterRecipient: () => ({ mutate: mockRegisterRecipient, isPending: false }),
}));

describe('OrganDashboard coordinator & recipient access boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hides coordinator-only recipient registration tab from citizens', () => {
    currentRoles = ['citizen'];
    render(<OrganDashboard />);

    expect(screen.getByRole('tab', { name: 'Register donor' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Register recipient' })).not.toBeInTheDocument();
  });

  it('allows coordinators to register a recipient using Digital Health ID', async () => {
    currentRoles = ['organ_authority'];

    render(<OrganDashboard />);

    fireEvent.click(screen.getByRole('tab', { name: 'Register recipient' }));
    fireEvent.input(screen.getByLabelText('Patient Digital Health ID'), { target: { value: 'MSH-88887777' } });
    fireEvent.change(screen.getByLabelText('Blood group'), { target: { value: 'O+' } });
    fireEvent.change(screen.getByLabelText('Organ needed'), { target: { value: 'kidney' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to waiting list' }));

    await waitFor(() => {
      expect(mockRegisterRecipient).toHaveBeenCalledWith(
        expect.objectContaining({
          digital_health_id: 'MSH-88887777',
          blood_group: 'O+',
          organ_needed: 'kidney',
          hla: [],
        }),
        expect.any(Object),
      );
    });
  });

  it('allows coordinator match review, donor engine execution, and schedule viewing', () => {
    currentRoles = ['organ_authority'];

    render(<OrganDashboard />);

    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(screen.getByText('Coordinator review')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Clinical review notes (required)'), {
      target: { value: 'HLA and blood compatibility confirmed' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Accept & notify' }));
    expect(mockReviewMatch).toHaveBeenCalledWith(
      { id: 'match-1', approve: true, notes: 'HLA and blood compatibility confirmed' },
      expect.any(Object),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Donor registry & engine' }));
    fireEvent.click(screen.getByRole('button', { name: 'Run matching engine' }));
    expect(mockRunMatching).toHaveBeenCalledWith('donor-1');

    fireEvent.click(screen.getByRole('tab', { name: 'Transplant schedules' }));
    expect(screen.getByText('No transplant surgeries scheduled yet')).toBeInTheDocument();
  });

  it('supports HLA allele chips, MELD score, verified hospital dropdown, visuals, and custody transit updates', async () => {
    currentRoles = ['organ_authority'];

    render(<OrganDashboard />);

    expect(screen.getByText('Waiting list by organ')).toBeInTheDocument();
    expect(screen.getByText('Transplant timeline')).toBeInTheDocument();
    expect(screen.getByText('MELD 29')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Update custody' }));
    fireEvent.change(screen.getByLabelText('Chain-of-custody stage'), { target: { value: 'in_transit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update custody stage' }));
    expect(mockUpdateTransit).toHaveBeenCalledWith(
      { matchId: 'match-2', stage: 'in_transit', notes: null },
      expect.any(Object),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Register recipient' }));
    fireEvent.input(screen.getByLabelText('Patient Digital Health ID'), { target: { value: 'MSH-99990000' } });
    fireEvent.change(screen.getByLabelText('Blood group'), { target: { value: 'A+' } });
    fireEvent.change(screen.getByLabelText('Organ needed'), { target: { value: 'liver' } });
    fireEvent.change(screen.getByLabelText('MELD score (6–40, optional)'), { target: { value: '32' } });
    fireEvent.change(screen.getByLabelText('Transplant hospital (optional)'), { target: { value: VERIFIED_HOSPITAL_ID } });
    fireEvent.change(screen.getByLabelText('HLA alleles (optional)'), { target: { value: 'A*02:01,' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to waiting list' }));

    await waitFor(() => {
      expect(mockRegisterRecipient).toHaveBeenCalledWith(
        expect.objectContaining({
          digital_health_id: 'MSH-99990000',
          blood_group: 'A+',
          organ_needed: 'liver',
          meld_score: 32,
          hospital_id: VERIFIED_HOSPITAL_ID,
          hla: ['A*02:01'],
        }),
        expect.any(Object),
      );
    });
  });
});
