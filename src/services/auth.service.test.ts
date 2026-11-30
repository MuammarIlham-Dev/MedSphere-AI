import { describe, it, expect, vi, beforeEach } from 'vitest';
import { authService } from './auth.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      signInWithOAuth: vi.fn(),
      signInWithOtp: vi.fn(),
      verifyOtp: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      updateUser: vi.fn(),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(),
        listFactors: vi.fn(),
        challenge: vi.fn(),
        verify: vi.fn(),
        enroll: vi.fn(),
        unenroll: vi.fn(),
      },
    },
  },
}));

describe('auth.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('forwards credentials, password reset, and metadata to Supabase auth flows', async () => {
    await authService.signInEmail('u@example.com', 'Password123', 'cap-1');
    await authService.signUpEmail('u@example.com', 'Password123', 'Amina', 'citizen', 'cap-2');
    await authService.signInGoogle();
    await authService.sendPhoneOtp('+8801711111111', 'cap-3');
    await authService.verifyPhoneOtp('+8801711111111', '123456');
    await authService.resetPassword('u@example.com');
    await authService.updatePassword('NewStrongPass1');
    await authService.enrollTotp();
    await authService.listMfaFactors();
    await authService.unenrollMfa('factor-1');

    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'u@example.com',
      password: 'Password123',
      options: { captchaToken: 'cap-1' },
    });
    expect(supabase.auth.updateUser).toHaveBeenCalledWith({ password: 'NewStrongPass1' });
    expect(supabase.auth.mfa.unenroll).toHaveBeenCalledWith({ factorId: 'factor-1' });
  });

  it('detects pending AAL2 challenge and completes TOTP challenge verification', async () => {
    vi.mocked(supabase.auth.mfa.getAuthenticatorAssuranceLevel).mockResolvedValueOnce({
      data: { currentLevel: 'aal1', nextLevel: 'aal2', currentAuthenticationMethods: [] },
      error: null,
    } as never);

    expect(await authService.needsMfaChallenge()).toBe(true);

    vi.mocked(supabase.auth.mfa.listFactors).mockResolvedValueOnce({
      data: { totp: [], phone: [], webauthn: [], all: [] },
      error: null,
    } as never);

    await expect(authService.verifyMfaTotp('123456')).rejects.toMatchObject({ code: 'MFA_NONE' });

    vi.mocked(supabase.auth.mfa.listFactors).mockResolvedValueOnce({
      data: { totp: [{ id: 'f1' }], phone: [], webauthn: [], all: [] },
      error: null,
    } as never);
    vi.mocked(supabase.auth.mfa.challenge).mockResolvedValueOnce({ data: { id: 'ch1' }, error: null } as never);
    vi.mocked(supabase.auth.mfa.verify).mockResolvedValueOnce({ data: { ok: true }, error: null } as never);

    await authService.verifyMfaTotp('654321');
    expect(supabase.auth.mfa.verify).toHaveBeenCalledWith({
      factorId: 'f1',
      challengeId: 'ch1',
      code: '654321',
    });

    vi.mocked(supabase.auth.mfa.challenge).mockResolvedValueOnce({ data: { id: 'ch2' }, error: null } as never);
    vi.mocked(supabase.auth.mfa.verify).mockResolvedValueOnce({ data: { ok: true }, error: null } as never);

    await authService.verifyEnrolledTotp('f2', '999888');
    expect(supabase.auth.mfa.verify).toHaveBeenCalledWith({
      factorId: 'f2',
      challengeId: 'ch2',
      code: '999888',
    });
  });
});
