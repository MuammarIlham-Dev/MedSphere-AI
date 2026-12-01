import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Login from './Login';
import { authService } from '@/services/auth.service';

const mockNavigate = vi.fn();
const mockToast = vi.fn();
const mockInit = vi.fn().mockResolvedValue(undefined);

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock('@/services/auth.service', () => ({
  authService: {
    signInEmail: vi.fn(),
    resendConfirmationEmail: vi.fn(),
    resetPassword: vi.fn(),
    needsMfaChallenge: vi.fn().mockResolvedValue(false),
    verifyMfaTotp: vi.fn(),
    sendPhoneOtp: vi.fn(),
    verifyPhoneOtp: vi.fn(),
    signInGoogle: vi.fn(),
  },
}));

vi.mock('@/stores/authStore', () => ({
  useAuthStore: <T,>(selector: (s: { mfaRequired: boolean; init: () => Promise<void> }) => T) =>
    selector({ mfaRequired: false, init: mockInit }),
}));

vi.mock('@/stores/uiStore', () => ({
  useUiStore: <T,>(selector: (s: { toast: typeof mockToast }) => T) => selector({ toast: mockToast }),
}));

vi.mock('@/components/security/Turnstile', () => ({
  Turnstile: () => null,
}));

describe('Login page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('signs in with email and redirects to /app or prompts MFA when required', async () => {
    vi.mocked(authService.signInEmail).mockResolvedValue({ data: {}, error: null } as never);
    vi.mocked(authService.needsMfaChallenge).mockResolvedValueOnce(false);

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );

    fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'patient@example.com' } });
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'Password123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(authService.signInEmail).toHaveBeenCalledWith('patient@example.com', 'Password123', undefined);
      expect(mockNavigate).toHaveBeenCalledWith('/app', { replace: true });
    });

    vi.mocked(authService.needsMfaChallenge).mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Two-factor verification' })).toBeInTheDocument();
  });

  it('supports password recovery requests via Forgot password flow', async () => {
    vi.mocked(authService.resetPassword).mockResolvedValueOnce({ data: {}, error: null } as never);

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(screen.getByRole('heading', { name: 'Reset password' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Account email'), { target: { value: 'recover@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(await screen.findByText(/password recovery link has been sent/i)).toBeInTheDocument();
    expect(authService.resetPassword).toHaveBeenCalledWith('recover@example.com');
  });

  it('requires at least 6 characters for login password', async () => {
    vi.mocked(authService.signInEmail).mockResolvedValue({ data: {}, error: null } as never);
    vi.mocked(authService.needsMfaChallenge).mockResolvedValueOnce(false);

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );

    fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'patient@example.com' } });
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: '12345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Minimum 6 characters')).toBeInTheDocument();
    expect(authService.signInEmail).not.toHaveBeenCalled();

    fireEvent.input(screen.getByLabelText('Password'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(authService.signInEmail).toHaveBeenCalledWith('patient@example.com', '123456', undefined);
    });
  });

  it('toggles password visibility with the eye button without submitting', () => {
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );

    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;
    const toggleBtn = screen.getByRole('button', { name: 'Show password' });

    expect(passwordInput.type).toBe('password');
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(toggleBtn);
    expect(passwordInput.type).toBe('text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(passwordInput.type).toBe('password');
    expect(authService.signInEmail).not.toHaveBeenCalled();
  });

  it('shows inline error and resend confirmation option when sign-in fails', async () => {
    vi.mocked(authService.signInEmail).mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'Email not confirmed' },
    } as never);
    vi.mocked(authService.resendConfirmationEmail).mockResolvedValueOnce({ data: {}, error: null } as never);

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );

    fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'galibhasan@gmail.com' } });
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/confirm your email address/i);
    expect(mockToast).toHaveBeenCalledWith('error', expect.stringMatching(/confirm your email/i));

    fireEvent.click(screen.getByRole('button', { name: 'Resend confirmation email' }));
    await waitFor(() => {
      expect(authService.resendConfirmationEmail).toHaveBeenCalledWith('galibhasan@gmail.com');
      expect(mockToast).toHaveBeenCalledWith('success', 'Confirmation link sent to galibhasan@gmail.com.');
    });
  });
});
