import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BloodBankDashboard from './BloodBankDashboard';
import { bloodService } from '@/services/blood.service';

const mockToast = vi.fn();
const mockCreateMutate = vi.fn();
const mockAddUnitBagMutate = vi.fn();
const mockRecordDeferralMutate = vi.fn();

vi.mock('@/stores/uiStore', () => ({
  useUiStore: <T,>(selector: (s: { toast: typeof mockToast }) => T) => selector({ toast: mockToast }),
}));

vi.mock('@/hooks/queries/useBloodQueries', () => ({
  useMyBank: () => ({ data: { id: 'bank-1', name: 'Dhaka Central Blood Bank' } }),
  useBloodInventory: () => ({
    data: [{ bank_id: 'bank-1', blood_group: 'O+', units_available: 3, units_reserved: 1 }],
  }),
  useBloodRequests: () => ({
    data: [
      { id: 'r1', patient_name: 'Patient Low', blood_group: 'A+', units: 1, urgency: 'low', created_at: '2026-11-27T08:00:00Z' },
      { id: 'r2', patient_name: 'Patient Critical', blood_group: 'O-', units: 2, urgency: 'critical', created_at: '2026-11-27T07:00:00Z' },
    ],
  }),
  useCreateBloodRequest: () => ({ mutate: mockCreateMutate, isPending: false }),
  useBloodUnitBags: () => ({
    data: [
      {
        id: 'bag-1',
        bank_id: 'bank-1',
        bag_code: 'BAG-2026-001',
        blood_group: 'O+',
        component_type: 'prbc',
        collected_at: '2026-11-26',
        expires_at: '2026-12-26',
        tti_status: 'cleared',
        crossmatch_patient_dhi: 'MSH-7771',
        status: 'available',
      },
    ],
    isLoading: false,
  }),
  useAddBloodUnitBag: () => ({ mutate: mockAddUnitBagMutate, isPending: false }),
  useDonorDeferrals: () => ({ data: [], isLoading: false }),
  useRecordDonorDeferral: () => ({ mutate: mockRecordDeferralMutate, isPending: false }),
}));

vi.mock('@/components/blood/BloodOfferInbox', () => ({ BloodOfferInbox: () => null }));
vi.mock('@/components/blood/BloodBankCommitmentInbox', () => ({ BloodBankCommitmentInbox: () => null }));
vi.mock('@/components/blood/HospitalBloodRequisitions', () => ({ HospitalBloodRequisitions: () => null }));
vi.mock('@/components/intelligence/AiDemandForecast', () => ({ AiDemandForecast: () => null }));

vi.mock('@/services/blood.service', () => ({
  bloodService: {
    upsertInventory: vi.fn().mockResolvedValue([]),
  },
}));

describe('BloodBankDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sorts critical requests first and updates inventory via controlled modal instead of window.prompt', async () => {
    const promptSpy = vi.spyOn(window, 'prompt').mockImplementation(() => null);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <BloodBankDashboard />
      </QueryClientProvider>,
    );

    const requestTexts = screen.getAllByText(/Patient (Critical|Low)/).map((el) => el.textContent);
    expect(requestTexts[0]).toContain('Patient Critical');
    expect(requestTexts[1]).toContain('Patient Low');

    fireEvent.click(screen.getByRole('button', { name: /O\+/ }));
    expect(promptSpy).not.toHaveBeenCalled();
    expect(screen.getByText('Update O+ inventory')).toBeInTheDocument();

    const unitsInput = screen.getByLabelText('Units available');
    fireEvent.change(unitsInput, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save inventory' }));

    await waitFor(() => {
      expect(bloodService.upsertInventory).toHaveBeenCalledWith([
        { bank_id: 'bank-1', blood_group: 'O+', units_available: 12 },
      ]);
    });
  });

  it('registers blood component unit bags and donor deferrals', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <BloodBankDashboard />
      </QueryClientProvider>,
    );

    expect(screen.getByText('BAG-2026-001')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Bag code'), { target: { value: 'BAG-2026-099' } });
    fireEvent.change(screen.getByLabelText('Component type'), { target: { value: 'platelets' } });
    fireEvent.change(screen.getByLabelText('Expiry date'), { target: { value: '2026-12-10' } });
    fireEvent.change(screen.getByLabelText('TTI screening status'), { target: { value: 'cleared' } });
    fireEvent.click(screen.getByRole('button', { name: 'Register unit bag' }));

    expect(mockAddUnitBagMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        bankId: 'bank-1',
        bagCode: 'BAG-2026-099',
        componentType: 'platelets',
        expiresAt: '2026-12-10',
        ttiStatus: 'cleared',
      }),
      expect.any(Object),
    );

    fireEvent.change(screen.getByLabelText('Donor Digital Health ID'), { target: { value: 'MSH-5555' } });
    fireEvent.change(screen.getByLabelText('Deferral reason'), { target: { value: 'Low hemoglobin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record deferral' }));

    expect(mockRecordDeferralMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        bankId: 'bank-1',
        donorDhi: 'MSH-5555',
        deferralType: 'temporary',
        reason: 'Low hemoglobin',
      }),
      expect.any(Object),
    );
  });
});
