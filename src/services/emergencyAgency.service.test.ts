import { describe, it, expect, vi, beforeEach } from 'vitest';
import { emergencyAgencyService } from './emergencyAgency.service';
import { supabase } from '@/lib/supabase';
import { publishEmergencyRealtime } from './emergencyRealtime.service';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
  },
}));

vi.mock('./emergencyRealtime.service', () => ({
  publishEmergencyRealtime: vi.fn().mockResolvedValue(undefined),
}));

describe('emergencyAgency.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads agency dispatches and broadcasts agency dispatch lifecycle events', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: [{ agency_id: 'ag-1' }], error: null } as never)
      .mockResolvedValueOnce({ data: [{ id: 'disp-1' }], error: null } as never)
      .mockResolvedValueOnce({ data: 2, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'disp-1', status: 'acknowledged' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'em-1', status: 'resolved' }, error: null } as never);

    const agencies = await emergencyAgencyService.myAgencies();
    expect(agencies).toHaveLength(1);

    await emergencyAgencyService.dispatchRequired('em-1');
    expect(publishEmergencyRealtime).toHaveBeenCalledWith('agency_dispatches_changed', 'em-1');

    const escalated = await emergencyAgencyService.escalate('em-1');
    expect(escalated).toBe(2);

    await emergencyAgencyService.acknowledge('disp-1', 'em-1');
    expect(publishEmergencyRealtime).toHaveBeenCalledWith('agency_dispatch_acknowledged', 'em-1', 'disp-1');

    await emergencyAgencyService.resolveNonAmbulance('em-1');
    expect(publishEmergencyRealtime).toHaveBeenCalledWith('status_changed', 'em-1');

    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: [], error: null } as never)
      .mockResolvedValueOnce({ data: [], error: null } as never)
      .mockResolvedValueOnce({ data: [], error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'disp-1', status: 'declined' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'disp-1', status: 'cancelled' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'ag-2' }, error: null } as never)
      .mockResolvedValueOnce({ data: { ok: true }, error: null } as never)
      .mockResolvedValueOnce({ data: { ok: true }, error: null } as never);

    await emergencyAgencyService.myDispatches();
    await emergencyAgencyService.operatorDispatches('em-1');
    await emergencyAgencyService.myEmergencyResponse('em-1');
    await emergencyAgencyService.decline('disp-1', 'em-1');
    await emergencyAgencyService.updateStatus('disp-1', 'em-1', 'cancelled', 'Resolved elsewhere');
    await emergencyAgencyService.createAgency({ name: 'Dhaka Fire', agencyType: 'fire', licenseNo: 'FIRE-1' });
    await emergencyAgencyService.setMember('ag-2', 'u1', true, 'responder');
    await emergencyAgencyService.setResponderRole('u1', true);

    expect(publishEmergencyRealtime).toHaveBeenCalledWith('agency_dispatch_declined', 'em-1', 'disp-1');
    expect(publishEmergencyRealtime).toHaveBeenCalledWith('agency_dispatch_cancelled', 'em-1', 'disp-1');
  });

  it('throws an Error instance with the backend message when dispatchRequired RPC fails', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({
      data: null,
      error: { code: '42702', message: 'column reference "agency_type" is ambiguous' },
    } as never);

    const promise = emergencyAgencyService.dispatchRequired('em-1');
    await expect(promise).rejects.toBeInstanceOf(Error);
    await expect(promise).rejects.toThrow('column reference "agency_type" is ambiguous');
  });
});
