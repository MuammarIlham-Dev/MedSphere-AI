import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ResetPassword from './ResetPassword';
import { supabase } from '@/lib/supabase';
import { authService } from '@/services/auth.service';

const mockNavigate = vi.fn();
const mockToast = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
    },
  },
}));

vi.mock('@/services/auth.service', () => ({
  authService: {
    updatePassword: vi.fn(),
  },
}));

vi.mock('@/stores/uiStore', () => ({
  useUiStore: <T,>(selector: (s: { toast: typeof mockToast }) => T) => selector({ toast: mockToast }),
}));

describe('ResetPassword page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows expired recovery notice when no recovery session exists', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({ data: { session: null }, error: null } as never);

    render(
      <MemoryRouter>
        <ResetPassword />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/recovery link is missing or expired/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to sign in' })).toBeInTheDocument();
  });

  it('validates password match and updates password when recovery session is active', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { access_token: 'recovery-tok' } },
      error: null,
    } as never);
    vi.mocked(authService.updatePassword).mockResolvedValueOnce({ data: {}, error: null } as never);

    render(
      <MemoryRouter>
        <ResetPassword />
      </MemoryRouter>,
    );

    const passwordInput = await screen.findByLabelText('New password');
    const confirmInput = screen.getByLabelText('Confirm password');

    fireEvent.input(passwordInput, { target: { value: 'StrongPass99' } });
    fireEvent.input(confirmInput, { target: { value: 'Mismatch99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();

    fireEvent.input(confirmInput, { target: { value: 'StrongPass99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));

    await waitFor(() => {
      expect(authService.updatePassword).toHaveBeenCalledWith('StrongPass99');
      expect(mockNavigate).toHaveBeenCalledWith('/login', { replace: true });
    });
  });
});
