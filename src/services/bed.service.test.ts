import { describe, it, expect, vi, beforeEach } from 'vitest';
import { bedService } from './bed.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
  },
}));

describe('bed.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('routes availability, bed requests, bed creation, approvals, admission, and discharge through RPCs', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);

    await bedService.availability('  Dhaka  ');
    expect(supabase.rpc).toHaveBeenCalledWith('get_public_bed_availability', { p_city: 'Dhaka' });

    await bedService.request({
      hospital_id: 'h1',
      category: 'icu',
      requested_from: '2026-12-01T10:00:00Z',
      reason: 'Post-op monitoring',
      contact_name: 'Tariq',
      contact_phone: '+8801711000000',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('request_bed', expect.objectContaining({ p_hospital_id: 'h1', p_category: 'icu' }));

    await bedService.cancel('req-1');
    await bedService.add({
      hospital_id: 'h1',
      ward_name: 'ICU-A',
      bed_number: '101',
      category: 'icu',
      citizen_visible: true,
      citizen_requestable: true,
      emergency_only: false,
    });
    await bedService.approve('req-1', 'bed-1');
    await bedService.admit('res-1');
    await bedService.discharge('adm-1');
    await bedService.setStatus('bed-1', 'available');
    await bedService.setStatus('bed-2', 'cleaning', ' Post-discharge turnover ');

    expect(supabase.rpc).toHaveBeenCalledWith('cancel_bed_request', { p_request_id: 'req-1' });
    expect(supabase.rpc).toHaveBeenCalledWith('create_hospital_bed', expect.objectContaining({ p_bed_number: '101' }));
    expect(supabase.rpc).toHaveBeenCalledWith('approve_bed_request', { p_request_id: 'req-1', p_bed_id: 'bed-1' });
    expect(supabase.rpc).toHaveBeenCalledWith('admit_bed_reservation', { p_reservation_id: 'res-1' });
    expect(supabase.rpc).toHaveBeenCalledWith('discharge_admission', { p_admission_id: 'adm-1' });
    expect(supabase.rpc).toHaveBeenCalledWith('set_hospital_bed_status', { p_bed_id: 'bed-1', p_status: 'available' });
    expect(supabase.rpc).toHaveBeenCalledWith('set_hospital_bed_status', {
      p_bed_id: 'bed-2',
      p_status: 'cleaning',
      p_notes: 'Post-discharge turnover',
    });

    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockImplementation(() => ({
        order: vi.fn().mockResolvedValue({ data: [], error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res),
      })),
    };
    vi.mocked(supabase.from).mockReturnValue(chain as never);

    await bedService.my('p1');
    await bedService.beds('h1');
    await bedService.requests('h1');
    await bedService.reservations('h1');
    await bedService.admissions('h1');
    expect(supabase.from).toHaveBeenCalledWith('hospital_beds');
    expect(supabase.from).toHaveBeenCalledWith('admissions');
  });
});
