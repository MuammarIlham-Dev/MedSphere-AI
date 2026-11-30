import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Register from './Register';
import { authService } from '@/services/auth.service';

const mockNavigate = vi.fn();
const mockToast = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock('@/services/auth.service', () => ({
  authService: {
    signUpEmail: vi.fn(),
  },
}));

vi.mock('@/stores/uiStore', () => ({
  useUiStore: <T,>(selector: (s: { toast: typeof mockToast }) => T) => selector({ toast: mockToast }),
}));

vi.mock('@/components/security/Turnstile', () => ({
  Turnstile: () => null,
}));

describe('Register page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('displays staff request notice and completes registration confirmation flow', async () => {
    vi.mocked(authService.signUpEmail).mockResolvedValueOnce({ data: {}, error: null } as never);

    render(
      <MemoryRouter>
        <Register />
      </MemoryRouter>,
    );

    fireEvent.input(screen.getByLabelText('Full name'), { target: { value: 'Dr. Arif' } });
    fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'arif@example.com' } });
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'StrongPass1' } });
    fireEvent.change(screen.getByLabelText('I am joining as'), { target: { value: 'doctor' } });

    expect(screen.getByText(/Professional signup is a request only/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => {
      expect(authService.signUpEmail).toHaveBeenCalledWith(
        'arif@example.com',
        'StrongPass1',
        'Dr. Arif',
        'doctor',
        undefined,
      );
    });
    expect(await screen.findByText('Check your inbox')).toBeInTheDocument();
  });

  it('captures citizen DOB, biological sex, and city during registration', async () => {
    vi.mocked(authService.signUpEmail).mockResolvedValueOnce({ data: {}, error: null } as never);

    render(
      <MemoryRouter>
        <Register />
      </MemoryRouter>,
    );

    fireEvent.input(screen.getByLabelText('Full name'), { target: { value: 'Nadia Rahman' } });
    fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'nadia@example.com' } });
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'StrongPass1' } });
    fireEvent.change(screen.getByLabelText('Date of birth'), { target: { value: '1997-04-12' } });
    fireEvent.change(screen.getByLabelText('Biological sex'), { target: { value: 'female' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Rajshahi' } });

    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => {
      expect(authService.signUpEmail).toHaveBeenCalledWith(
        'nadia@example.com',
        'StrongPass1',
        'Nadia Rahman',
        'citizen',
        undefined,
        { dob: '1997-04-12', gender: 'female', city: 'Rajshahi' },
      );
    });
  });
});
