import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCloseAbly = vi.fn();
const mockCloseBloodAbly = vi.fn();
const mockCloseEmergencyAbly = vi.fn();
const mockClearOfflineMedicalId = vi.fn();
const mockQueryClientClear = vi.fn();

const mockGetSession = vi.fn();
const mockGetUser = vi.fn();
const mockSignOut = vi.fn();
const mockGetAal = vi.fn();
const mockOnAuthStateChange = vi.fn();
const mockFromSingle = vi.fn();

let capturedAuthCb: ((event: string, session: unknown) => Promise<void>) | undefined;

vi.mock('@/lib/ably', () => ({ closeAbly: () => mockCloseAbly() }));
vi.mock('@/lib/bloodAbly', () => ({ closeBloodAbly: () => mockCloseBloodAbly() }));
vi.mock('@/lib/emergencyAbly', () => ({ closeEmergencyAbly: () => mockCloseEmergencyAbly() }));
vi.mock('@/lib/offlineMedicalId', () => ({ clearOfflineMedicalId: () => mockClearOfflineMedicalId() }));
vi.mock('@/lib/queryClient', () => ({ queryClient: { clear: () => mockQueryClientClear() } }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
      getUser: () => mockGetUser(),
      signOut: () => mockSignOut(),
      mfa: { getAuthenticatorAssuranceLevel: () => mockGetAal() },
      onAuthStateChange: (cb: (event: string, session: unknown) => Promise<void>) => {
        capturedAuthCb = cb;
        mockOnAuthStateChange(cb);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => mockFromSingle(),
        }),
      }),
    }),
  },
}));

describe('authStore resilience and PHI cleanup', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    capturedAuthCb = undefined;
    localStorage.clear();
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockGetUser.mockResolvedValue({ data: { user: null } });
    mockSignOut.mockResolvedValue({ error: null });
    mockGetAal.mockResolvedValue({ data: { nextLevel: 'aal1', currentLevel: 'aal1' } });
    mockFromSingle.mockResolvedValue({ data: null, error: null });
  });

  it('clears offline Medical ID, React Query cache, and Ably clients on signOut and session expiry', async () => {
    const { useAuthStore } = await import('./authStore');
    await useAuthStore.getState().init();

    await useAuthStore.getState().signOut();
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockCloseAbly).toHaveBeenCalledTimes(1);
    expect(mockCloseBloodAbly).toHaveBeenCalledTimes(1);
    expect(mockCloseEmergencyAbly).toHaveBeenCalledTimes(1);
    expect(mockClearOfflineMedicalId).toHaveBeenCalledTimes(1);
    expect(mockQueryClientClear).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('signedOut');

    vi.clearAllMocks();
    expect(capturedAuthCb).toBeDefined();
    await capturedAuthCb!('SIGNED_OUT', null);
    expect(mockClearOfflineMedicalId).toHaveBeenCalledTimes(1);
    expect(mockQueryClientClear).toHaveBeenCalledTimes(1);
    expect(mockCloseAbly).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('signedOut');
  });

  it('recovers cleanly to signedOut with PHI cleanup on init error and deduplicates concurrent init() listeners', async () => {
    const { useAuthStore } = await import('./authStore');

    mockGetSession.mockRejectedValueOnce(new Error('network down'));
    await useAuthStore.getState().init();
    expect(useAuthStore.getState().status).toBe('signedOut');
    expect(useAuthStore.getState().mfaRequired).toBe(false);
    expect(mockClearOfflineMedicalId).toHaveBeenCalled();
    expect(mockQueryClientClear).toHaveBeenCalled();

    mockGetSession.mockResolvedValue({
      data: { session: { access_token: 'tok', user: { id: 'u-1' } } },
    });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u-1' } } });
    mockFromSingle.mockResolvedValue({
      data: { id: 'u-1', role: 'doctor', full_name: 'Dr. Test', created_at: '2026-01-01T00:00:00Z' },
      error: null,
    });
    mockGetAal.mockResolvedValue({ data: { nextLevel: 'aal2', currentLevel: 'aal1' } });

    await Promise.all([useAuthStore.getState().init(), useAuthStore.getState().init()]);
    expect(useAuthStore.getState().status).toBe('signedIn');
    expect(useAuthStore.getState().mfaRequired).toBe(true);
    expect(useAuthStore.getState().hasRole('doctor')).toBe(true);
    // Listener is registered once despite concurrent/multiple init() calls
    expect(mockOnAuthStateChange).toHaveBeenCalledTimes(1);
  });
});
