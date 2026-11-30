import { describe, it, expect, vi, beforeEach } from 'vitest';
import { supabase } from './supabase';

const mockClose = vi.fn();
const mockPublish = vi.fn().mockResolvedValue(undefined);
const mockGet = vi.fn(() => ({ publish: mockPublish }));
let lastAuthCallback: ((params: unknown, cb: (err: unknown, token: unknown) => void) => Promise<void>) | null = null;

vi.mock('ably', () => ({
  Realtime: vi.fn((opts: { authCallback: typeof lastAuthCallback }) => {
    lastAuthCallback = opts.authCallback;
    return {
      channels: { get: mockGet },
      close: mockClose,
      auth: { authorize: vi.fn().mockResolvedValue(undefined) },
    };
  }),
}));

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
    },
  },
}));

describe('Ably realtime token clients', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lastAuthCallback = null;
  });

  it('ably.ts manages singleton connection, channel publishing, and authCallback token handling', async () => {
    vi.resetModules();
    const { ablyChannel, publish, closeAbly } = await import('./ably');

    await publish('notify:user:1', 'notify:new', {
      notification: { type: 'info', title: 'Alert', body: 'msg', priority: 'normal' },
    });
    ablyChannel('presence:doctors');
    expect(mockGet).toHaveBeenCalledWith('notify:user:1');
    expect(mockPublish).toHaveBeenCalledTimes(1);

    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({ data: { session: null }, error: null } as never);
    const cb = vi.fn();
    await lastAuthCallback!({}, cb);
    expect(cb).toHaveBeenCalledWith('Unauthenticated for Ably session', null);

    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { access_token: 'jwt-abc' } },
      error: null,
    } as never);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ keyName: 'k1', mac: 'm1' }), { status: 200 }),
    );
    await lastAuthCallback!({}, cb);
    expect(cb).toHaveBeenLastCalledWith(null, { keyName: 'k1', mac: 'm1' });

    closeAbly();
    expect(mockClose).toHaveBeenCalled();
  });

  it('bloodAbly.ts and emergencyAbly.ts obtain scoped channels and handle unauthenticated authCallback', async () => {
    vi.resetModules();
    const { bloodAblyChannel, closeBloodAbly } = await import('./bloodAbly');
    const { emergencyChannel, authorizeEmergencyAbly, closeEmergencyAbly } = await import('./emergencyAbly');

    bloodAblyChannel('blood:city:Dhaka');
    expect(lastAuthCallback).not.toBeNull();
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({ data: { session: null }, error: null } as never);
    const cbBlood = vi.fn();
    await lastAuthCallback!({}, cbBlood);
    expect(cbBlood).toHaveBeenCalledWith('Unauthenticated for Blood Ably session', null);

    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { access_token: 'jwt-blood' } },
      error: null,
    } as never);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('forbidden', { status: 403 }),
    );
    await lastAuthCallback!({}, cbBlood);
    expect(cbBlood).toHaveBeenLastCalledWith('Blood Ably token request failed: 403 forbidden', null);

    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { access_token: 'jwt-blood' } },
      error: null,
    } as never);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ keyName: 'b-k', mac: 'b-m' }), { status: 200 }),
    );
    await lastAuthCallback!({}, cbBlood);
    expect(cbBlood).toHaveBeenLastCalledWith(null, { keyName: 'b-k', mac: 'b-m' });

    emergencyChannel('sos:emergency:1');
    await authorizeEmergencyAbly();
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({ data: { session: null }, error: null } as never);
    const cbEmergency = vi.fn();
    await lastAuthCallback!({}, cbEmergency);
    expect(cbEmergency).toHaveBeenCalledWith('Unauthenticated for Emergency Ably session', null);

    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { access_token: 'jwt-em' } },
      error: null,
    } as never);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ keyName: 'em-k', mac: 'em-m' }), { status: 200 }),
    );
    await lastAuthCallback!({}, cbEmergency);
    expect(cbEmergency).toHaveBeenLastCalledWith(null, { keyName: 'em-k', mac: 'em-m' });

    const { publishEmergencyLocation } = await import('./emergencyAbly');
    await publishEmergencyLocation('amb-1', 23.81, 90.41);
    expect(mockPublish).toHaveBeenCalledWith('track:loc', expect.objectContaining({ lat: 23.81, lng: 90.41 }));

    closeBloodAbly();
    closeEmergencyAbly();
    expect(mockClose).toHaveBeenCalledTimes(2);
  });
});
