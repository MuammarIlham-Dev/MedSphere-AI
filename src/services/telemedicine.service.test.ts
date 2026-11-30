import { describe, it, expect, vi, beforeEach } from 'vitest';
import { telemedicineService } from './telemedicine.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    auth: {
      getSession: vi.fn(),
    },
  },
}));

describe('telemedicine.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads video appointments and invokes session lifecycle RPCs', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);

    await telemedicineService.videoAppointments();
    await telemedicineService.markJoined('sess-1');
    await telemedicineService.heartbeat('sess-1');
    await telemedicineService.leave('sess-1');
    await telemedicineService.end('sess-1');
    await telemedicineService.conversation('apt-1');

    expect(supabase.rpc).toHaveBeenCalledWith('get_my_video_appointments');
    expect(supabase.rpc).toHaveBeenCalledWith('mark_telemedicine_joined', { p_session_id: 'sess-1' });
    expect(supabase.rpc).toHaveBeenCalledWith('heartbeat_telemedicine_session', { p_session_id: 'sess-1' });
    expect(supabase.rpc).toHaveBeenCalledWith('leave_telemedicine_session', { p_session_id: 'sess-1' });
    expect(supabase.rpc).toHaveBeenCalledWith('end_telemedicine_session', { p_session_id: 'sess-1' });
    expect(supabase.rpc).toHaveBeenCalledWith('get_or_create_appointment_conversation', { p_appointment_id: 'apt-1' });
  });

  it('requests a Daily room token when authenticated and fails closed otherwise', async () => {
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({ data: { session: null }, error: null } as never);
    await expect(telemedicineService.join('apt-1')).rejects.toThrow('Not authenticated');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ sessionId: 's1', token: 'tok', url: 'https://daily.co/r1' }), { status: 200 }),
    );
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { access_token: 'jwt-1' } },
      error: null,
    } as never);

    const ctx = await telemedicineService.join('apt-1');
    expect(ctx.sessionId).toBe('s1');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://test.supabase.co/functions/v1/daily-room',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer jwt-1' }),
      }),
    );

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Outside join window' }), { status: 403 }),
    );
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { access_token: 'jwt-1' } },
      error: null,
    } as never);
    await expect(telemedicineService.join('apt-1')).rejects.toThrow('Outside join window');

    fetchSpy.mockResolvedValueOnce(new Response('bad-json', { status: 502 }));
    vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
      data: { session: { access_token: 'jwt-1' } },
      error: null,
    } as never);
    await expect(telemedicineService.join('apt-1')).rejects.toThrow('Unable to join telemedicine session');
  });
});
