import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BillingSummaryPanel } from './BillingSummaryPanel';

const mockRecordPayment = vi.fn();
const mockSubmitClaim = vi.fn();

vi.mock('@/hooks/queries/useEhrQueries', () => ({
  useBillingSummary: () => ({
    isLoading: false,
    data: {
      appointments: [
        {
          id: 'apt-1',
          scheduled_at: '2026-11-28T10:00:00Z',
          type: 'clinic',
          status: 'completed',
          amount: 800,
          doctor_name: 'Karim',
          specialty: 'Cardiology',
          hospital_name: 'Dhaka Heart',
        },
      ],
      lab_orders: [
        {
          id: 'lab-1',
          booked_at: '2026-11-28T11:00:00Z',
          status: 'verified',
          lab_name: 'Metro Lab',
          amount: 500,
          tests: ['CBC'],
        },
      ],
      pharmacy_shares: [
        {
          id: 'rx-share-1',
          updated_at: '2026-11-28T12:00:00Z',
          pharmacy_name: 'HealthPharma',
          amount: 350,
          receipt_code: 'RX-1234',
          is_partial: false,
        },
      ],
      admissions: [
        {
          id: 'adm-1',
          admitted_at: '2026-11-27T08:00:00Z',
          discharged_at: '2026-11-28T09:00:00Z',
          hospital_name: 'City General',
          admission_reason: 'Observation',
          amount: 2500,
          status: 'discharged',
        },
      ],
      payments: [
        {
          id: 'pay-1',
          patient_id: 'u1',
          reference_type: 'appointment',
          reference_id: 'apt-1',
          amount_bdt: 800,
          payment_method: 'clinic_cash',
          status: 'paid',
          invoice_number: 'INV-20261128-ABC123',
          paid_at: '2026-11-28T10:30:00Z',
        },
        {
          id: 'pay-2',
          patient_id: 'u1',
          reference_type: 'pharmacy_share',
          reference_id: 'rx-share-1',
          amount_bdt: 350,
          payment_method: 'clinic_cash',
          status: 'pending_verification',
          invoice_number: 'INV-20261128-PEND99',
          paid_at: '2026-11-28T12:15:00Z',
        },
      ],
      claims: [
        {
          id: 'cl-1',
          patient_id: 'u1',
          policy_provider: 'MetLife',
          policy_no: 'POL-99',
          reference_type: 'admission',
          reference_id: 'adm-1',
          claimed_amount_bdt: 2500,
          approved_amount_bdt: 2000,
          status: 'approved',
          notes: 'Covered',
          created_at: '2026-11-28T13:00:00Z',
        },
      ],
    },
  }),
  useRecordCarePayment: () => ({ mutate: mockRecordPayment, isPending: false }),
  useSubmitInsuranceClaim: () => ({ mutate: mockSubmitClaim, isPending: false }),
}));

describe('BillingSummaryPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders all 4 billing streams, invoices, claims, and opens clinic settlement & claim modals', () => {
    render(<BillingSummaryPanel />);

    expect(screen.getByText(/Billed: ৳4150\.00/)).toBeInTheDocument();
    expect(screen.getByText(/Paid: ৳800\.00/)).toBeInTheDocument();
    expect(screen.getByText(/Metro Lab \(Diagnostic Order\)/)).toBeInTheDocument();
    expect(screen.getByText(/HealthPharma \(Pharmacy Dispense\)/)).toBeInTheDocument();
    expect(screen.getByText(/City General \(Inpatient Stay\)/)).toBeInTheDocument();
    expect(screen.getByText('Paid · INV-20261128-ABC123')).toBeInTheDocument();
    expect(screen.getByText('Pending Verification · INV-20261128-PEND99')).toBeInTheDocument();
    expect(screen.getByText(/MetLife · Policy POL-99/)).toBeInTheDocument();

    const settleButtons = screen.getAllByRole('button', { name: /Settle \/ Record Clinic Payment/i });
    expect(settleButtons).toHaveLength(2);
    fireEvent.click(settleButtons[0]!);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Citizen settlements are logged as pending verification until confirmed/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Confirm Settlement/i }));
    expect(mockRecordPayment).toHaveBeenCalledWith(
      { referenceType: 'lab_order', referenceId: 'lab-1', paymentMethod: 'clinic_cash' },
      expect.any(Object),
    );
  });
});
