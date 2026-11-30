import { describe, it, expect, vi, beforeEach } from 'vitest';
import { chatService } from './chat.service';
import { supabase } from '@/lib/supabase';
import { publish } from '@/lib/ably';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
    auth: {
      getUser: vi.fn(),
    },
  },
}));

vi.mock('@/lib/ably', () => ({
  publish: vi.fn().mockResolvedValue(undefined),
}));

describe('chat.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resolves appointment conversation, fetches history, and publishes sent messages', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: { id: 'conv-1' }, error: null } as never);
    const conv = await chatService.forAppointment('apt-1');
    expect(conv.id).toBe('conv-1');

    const limit = vi.fn().mockResolvedValueOnce({ data: [{ id: 'm1', body: 'Hello' }], error: null });
    vi.mocked(supabase.from).mockReturnValueOnce({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({ limit }),
        }),
      }),
    } as never);
    const history = await chatService.history('conv-1');
    expect(history).toHaveLength(1);

    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null } as never);
    const single = vi.fn().mockResolvedValueOnce({ data: { id: 'm2', body: 'Take fluids' }, error: null });
    vi.mocked(supabase.from).mockReturnValueOnce({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({ single }),
      }),
    } as never);

    const msg = await chatService.send('conv-1', 'Take fluids');
    expect(msg.id).toBe('m2');
    expect(publish).toHaveBeenCalledWith('chat:conv-1', 'chat:message', { message: { id: 'm2', body: 'Take fluids' } });
  });

  it('lists patient/doctor care conversations via scoped RPC', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({
      data: [{ id: 'conv-1', counterpart_name: 'Dr. Karim' }],
      error: null,
    } as never);

    const list = await chatService.listMine();
    expect(supabase.rpc).toHaveBeenCalledWith('get_my_conversations');
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe('conv-1');
  });
});
