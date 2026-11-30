import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MyAppointments from './MyAppointments';

const mockUpdateMutate = vi.fn();
const mockRescheduleMutate = vi.fn();
const mockUseMyAppointments = vi.fn();

const defaultAppointments = [
  {
    id: 'apt-upcoming',
    patient_id: 'p1',
    doctor_id: 'd1',
    hospital_id: null,
    scheduled_at: '2099-05-01T10:00:00Z',
    day: '2099-05-01',
    duration_min: 20,
    type: 'clinic',
    status: 'confirmed',
    token_number: 4,
    reason: null,
    cancel_reason: null,
    created_at: '2026-01-01T00:00:00Z',
    doctor_name: 'Rahman',
    specialty: 'Cardiology',
  },
  {
    id: 'apt-past',
    patient_id: 'p1',
    doctor_id: 'd2',
    hospital_id: null,
    scheduled_at: '2020-01-01T10:00:00Z',
    day: '2020-01-01',
    duration_min: 15,
    type: 'video',
    status: 'completed',
    token_number: 2,
    reason: null,
    cancel_reason: null,
    created_at: '2020-01-01T00:00:00Z',
    doctor_name: 'Sultana',
    specialty: 'General Medicine',
  },
];

vi.mock('@/hooks/queries/useAppointmentQueries', () => ({
  useMyAppointments: () => mockUseMyAppointments(),
  useUpdateAppointmentStatus: () => ({ mutate: mockUpdateMutate, isPending: false }),
  useRescheduleAppointment: () => ({ mutate: mockRescheduleMutate, isPending: false }),
  useDoctorSlots: () => ({
    data: [{ slot_at: '2099-05-02T10:00:00Z', available: true }],
    isLoading: false,
  }),
  useAppointmentFeedback: () => ({ data: [], isLoading: false }),
  useSubmitAppointmentFeedback: () => ({ mutate: vi.fn(), isPending: false }),
}));

describe('MyAppointments page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseMyAppointments.mockReturnValue({
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
      data: defaultAppointments,
    });
  });

  it('switches between upcoming/past tabs and uses controlled modal for cancellation', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => true);

    render(
      <MemoryRouter>
        <MyAppointments />
      </MemoryRouter>,
    );

    expect(screen.getByText('Dr. Rahman')).toBeInTheDocument();
    expect(screen.queryByText('Dr. Sultana')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reschedule' }));
    expect(screen.getByText('Reschedule Appointment')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /04:00 PM/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm New Time' }));
    expect(mockRescheduleMutate).toHaveBeenCalledWith(
      { id: 'apt-upcoming', scheduledAt: '2099-05-02T10:00:00Z' },
      expect.any(Object),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Keep Current Time' }));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByText('Cancel appointment?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }));
    expect(mockUpdateMutate).toHaveBeenCalledWith(
      { id: 'apt-upcoming', status: 'cancelled', reason: 'Cancelled by patient' },
      expect.any(Object),
    );

    fireEvent.click(screen.getByRole('button', { name: /Past & Cancelled/i }));
    expect(screen.getByText('Dr. Sultana')).toBeInTheDocument();
  });

  it('shows error state with retry and directory CTA on empty upcoming list', () => {
    const refetch = vi.fn();
    mockUseMyAppointments.mockReturnValueOnce({
      isLoading: false,
      isError: true,
      error: new Error('authentication required'),
      refetch,
      data: undefined,
    });

    const { rerender } = render(
      <MemoryRouter>
        <MyAppointments />
      </MemoryRouter>,
    );

    expect(screen.getByText('Unable to load appointments')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(refetch).toHaveBeenCalledTimes(1);

    mockUseMyAppointments.mockReturnValueOnce({
      isLoading: false,
      isError: false,
      error: null,
      refetch,
      data: [],
    });

    rerender(
      <MemoryRouter>
        <MyAppointments />
      </MemoryRouter>,
    );

    expect(screen.getByText('No upcoming appointments')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Browse Doctor Directory' })).toBeInTheDocument();
  });
});
