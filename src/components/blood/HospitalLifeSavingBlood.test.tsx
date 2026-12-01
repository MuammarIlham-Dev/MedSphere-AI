import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { HospitalLifeSavingBlood } from './HospitalLifeSavingBlood';
import type { HospitalEligibleDonor } from '@/types/bloodNetwork';

const mockEligibleDonors = vi.fn<() => { data: HospitalEligibleDonor[]; isLoading: boolean }>(() => ({
  data: [],
  isLoading: false,
}));
const mockCreateMutate = vi.fn();

vi.mock('@/hooks/queries/useBloodQueries', () => ({
  useHospitalEligibleDonors: () => mockEligibleDonors(),
}));

vi.mock('@/hooks/queries/useBloodBroadcastQueries', () => ({
  useHospitalBloodBroadcasts: () => ({ data: [] }),
  useHospitalBloodBroadcastResponses: () => ({ data: [] }),
  useCreateHospitalBloodBroadcast: () => ({ mutate: mockCreateMutate, isPending: false }),
  useConfirmHospitalBloodResponse: () => ({ mutate: vi.fn(), isPending: false }),
  useDeclineHospitalBloodResponse: () => ({ mutate: vi.fn(), isPending: false }),
  useCloseHospitalBloodBroadcast: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('@/hooks/queries/useBloodFulfillmentQueries', () => ({
  useBloodRequestCoverage: () => ({ data: [] }),
}));

describe('HospitalLifeSavingBlood eligible donors & emergency broadcasts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEligibleDonors.mockReturnValue({
      data: [
        {
          donor_id: 'd1',
          blood_group: 'O+',
          donor_city: 'Dhaka',
          distance_km: 1.4,
          share_name: false,
          share_phone: false,
          donor_name: null,
          donor_phone: null,
          last_donation_at: '2025-05-01',
          donation_count: 2,
        },
        {
          donor_id: 'd2',
          blood_group: 'A+',
          donor_city: 'Dhaka',
          distance_km: 3.1,
          share_name: true,
          share_phone: false,
          donor_name: 'Nadia Rahman',
          donor_phone: null,
          last_donation_at: null,
          donation_count: 0,
        },
        {
          donor_id: 'd3',
          blood_group: 'O-',
          donor_city: 'Dhaka',
          distance_km: 4.5,
          share_name: true,
          share_phone: true,
          donor_name: 'Tariq Islam',
          donor_phone: '+8801711223344',
          last_donation_at: null,
          donation_count: 0,
        },
      ],
      isLoading: false,
    });
  });

  it('renders eligible city donors respecting name and phone privacy opt-in flags', () => {
    render(<HospitalLifeSavingBlood hospitalId="hosp-1" />);

    expect(screen.getByText('Eligible donors in your city (3)')).toBeInTheDocument();
    expect(screen.getByText('Anonymous eligible donor')).toBeInTheDocument();
    expect(screen.getByText('Nadia Rahman')).toBeInTheDocument();
    expect(screen.getByText('Tariq Islam')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '+8801711223344' })).toHaveAttribute(
      'href',
      'tel:+8801711223344',
    );
  });

  it('lets hospitals set emergency reason and time-limit preset in broadcast modal', () => {
    render(<HospitalLifeSavingBlood hospitalId="hosp-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'New donor broadcast' }));

    fireEvent.change(screen.getByLabelText(/Patient name/i), { target: { value: 'Patient X' } });
    fireEvent.change(screen.getByLabelText(/^Mode$/i), { target: { value: 'emergency' } });
    fireEvent.change(screen.getByLabelText(/Emergency \/ clinical reason/i), {
      target: { value: 'Accident / Trauma' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Within 1 hour' }));

    fireEvent.click(screen.getByRole('button', { name: 'Activate donor broadcast' }));

    expect(mockCreateMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        hospitalId: 'hosp-1',
        patientName: 'Patient X',
        bloodGroup: 'O+',
        broadcastMode: 'emergency',
        urgency: 'critical',
        durationMinutes: 60,
        emergencyReason: 'Accident / Trauma',
      }),
      expect.any(Object),
    );
  });
});
