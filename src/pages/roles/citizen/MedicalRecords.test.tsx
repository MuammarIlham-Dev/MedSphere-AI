import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { MedicalRecords } from './MedicalRecords';

const mockNavigate = vi.fn();
const mockCreateLabOrder = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('@/lib/gsap', () => ({
  useReveal: vi.fn(),
  usePageEnter: vi.fn(),
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: <T,>(selector: (s: { profile: { id: string; full_name: string; digital_health_id: string; address: string; city: string } }) => T) =>
    selector({
      profile: {
        id: 'p1',
        full_name: 'Nadia Rahman',
        digital_health_id: 'MSH-10000010',
        address: 'Banani',
        city: 'Dhaka',
      },
    }),
}));

vi.mock('@/stores/uiStore', () => ({
  useUiStore: <T,>(selector: (s: { toast: () => void }) => T) => selector({ toast: vi.fn() }),
}));

vi.mock('@/hooks/queries/useEhrQueries', () => ({
  useMyMedicalRecords: () => ({
    isLoading: false,
    data: [
      {
        id: 'rec-12345678',
        patient_id: 'p1',
        doctor_id: 'd1',
        appointment_id: 'apt-1',
        type: 'consultation',
        title: 'Cardiology Consult',
        diagnosis: 'Mild Hypertension',
        notes: 'Monitor BP daily',
        care_plan: 'Low sodium diet',
        vitals: { systolic_bp_mmhg: 130 },
        attachments: [],
        created_at: '2026-11-28T10:00:00Z',
      },
    ],
  }),
  useMyLabReports: () => ({ isLoading: false, data: [] }),
  useMyPrescriptions: () => ({ isLoading: false, data: [] }),
  useLabReportHistory: () => ({ isLoading: false, data: [] }),
  useMyClinicalReferrals: () => ({
    data: [
      {
        id: 'ref-card-1',
        patient_id: 'p1',
        referring_doctor_id: 'd0',
        appointment_id: 'apt-0',
        target_specialty: 'Cardiology',
        target_doctor_id: null,
        urgency: 'high',
        clinical_summary: 'Specialist ECG review',
        status: 'open',
        booked_appointment_id: null,
        created_at: '2026-11-28T09:00:00Z',
      },
    ],
  }),
  useMyLabOrders: () => ({
    isLoading: false,
    data: [
      {
        order_id: 'ord-1',
        lab_id: 'lab-1',
        lab_name: 'Metro Diagnostics',
        lab_city: 'Dhaka',
        priority: 'standard',
        order_status: 'pending',
        collection_type: 'home_collection',
        collection_address: 'Banani Road 11',
        collection_window: '08:00 AM - 10:00 AM',
        booked_at: '2026-11-28T09:30:00Z',
        items: [
          {
            item_id: 'item-1',
            test_id: 't1',
            test_name: 'Fasting Lipid Profile',
            price: 900,
            prep_instructions: 'Fast for 10-12 hours before draw',
            sample_status: 'ordered',
            specimen_barcode: 'ACC-99887766',
            sample_rejection_reason: 'Hemolyzed sample — re-collection required',
          },
        ],
      },
    ],
  }),
  useLabTests: () => ({
    data: [
      { id: 't1', code: 'LIPID', name: 'Fasting Lipid Profile', category: 'Biochemistry', sample_type: 'Blood', price: 900, prep_instructions: 'Fast 10-12 hours' },
    ],
  }),
  useVerifiedLaboratories: () => ({
    data: [{ id: 'lab-1', name: 'Metro Diagnostics', city: 'Dhaka' }],
  }),
  useCreateCitizenLabOrder: () => ({ mutate: mockCreateLabOrder, isPending: false }),
  useMyMedicationReminders: () => ({ isLoading: false, data: [] }),
  useCreateMedicationReminder: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteMedicationReminder: () => ({ mutate: vi.fn(), isPending: false }),
  useMyPrescriptionShares: () => ({ data: [] }),
  useVerifiedPharmacies: () => ({ data: [] }),
  useSharePrescription: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelPrescriptionShare: () => ({ mutate: vi.fn(), isPending: false }),
  useMyRefillRequests: () => ({ data: [] }),
  useRequestPrescriptionRefill: () => ({ mutate: vi.fn(), isPending: false }),
  usePharmacyStockForPrescription: () => ({ data: [] }),
  useMyVaccinations: () => ({ isLoading: false, data: [] }),
  useAddVaccination: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteVaccination: () => ({ mutate: vi.fn(), isPending: false }),
  useUploadPatientDocument: () => ({ mutate: vi.fn(), isPending: false }),
  useBillingSummary: () => ({ isLoading: false, data: { appointments: [], lab_orders: [] } }),
  useRecordCarePayment: () => ({ mutate: vi.fn(), isPending: false }),
  useSubmitInsuranceClaim: () => ({ mutate: vi.fn(), isPending: false }),
}));

describe('MedicalRecords Track 4 diagnostics, referrals, and safe AVS print', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders open specialist referrals, home phlebotomy order details, and prints AVS safely without innerHTML', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <MedicalRecords />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // 1-click Specialist Referral booking navigation
    expect(screen.getByText('Specialist ECG review')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Book Specialist/i }));
    expect(mockNavigate).toHaveBeenCalledWith('/app/directory?specialty=Cardiology&referral=ref-card-1');

    // Home phlebotomy diagnostics tracking details
    expect(screen.getByText('ACC-99887766')).toBeInTheDocument();
    expect(screen.getByText(/Fast for 10-12 hours before draw/)).toBeInTheDocument();
    expect(screen.getByText(/Sample re-collection needed: Hemolyzed sample/)).toBeInTheDocument();

    // Printable AVS window constructed via DOM APIs (no innerHTML)
    const printMock = vi.fn();
    const focusMock = vi.fn();
    const fakeDoc = document.implementation.createHTMLDocument('AVS');
    const fakePopup = { document: fakeDoc, opener: window, focus: focusMock, print: printMock };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(fakePopup as unknown as Window);

    fireEvent.click(screen.getByRole('button', { name: /Print Visit Summary \(AVS\)/i }));
    expect(openSpy).toHaveBeenCalled();
    expect(fakePopup.opener).toBeNull();
    expect(fakeDoc.body.textContent).toContain('MedSphere AI — After-Visit Summary (AVS)');
    expect(fakeDoc.body.textContent).toContain('Mild Hypertension');
    expect(fakeDoc.querySelector('svg[aria-label="After-Visit Summary QR verification code"]')).not.toBeNull();
    expect(focusMock).toHaveBeenCalled();
    expect(printMock).toHaveBeenCalled();

    openSpy.mockRestore();
  });
});
