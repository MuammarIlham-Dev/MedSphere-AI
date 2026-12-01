import { describe, it, expect, vi, beforeEach } from 'vitest';
import { bloodBroadcastService } from './bloodBroadcast.service';
import { bloodFulfillmentService } from './bloodFulfillment.service';
import { bloodRealtimeService } from './bloodRealtime.service';
import { emergencyRealtimeService } from './emergencyRealtime.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    functions: {
      invoke: vi.fn().mockResolvedValue({ data: {}, error: null }),
    },
  },
}));

describe('blood broadcast, fulfillment, and realtime services', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('publishes blood and emergency realtime events through Edge Functions', async () => {
    await bloodRealtimeService.publish('req-1', 'created');
    await emergencyRealtimeService.publish('sos_created', 'em-1', 'disp-1');

    expect(supabase.functions.invoke).toHaveBeenCalledWith('blood-ably-event', {
      body: { requestId: 'req-1', action: 'created' },
    });
    expect(supabase.functions.invoke).toHaveBeenCalledWith('emergency-ably-event', {
      body: { action: 'sos_created', emergencyId: 'em-1', dispatchId: 'disp-1' },
    });
  });

  it('routes blood broadcasts and donor donation confirmations through RPCs', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: { id: 'req-9' }, error: null } as never)
      .mockResolvedValueOnce({ data: { request_id: 'req-9' }, error: null } as never)
      .mockResolvedValueOnce({ data: [{ response_id: 'resp-1', request_id: 'req-9' }], error: null } as never)
      .mockResolvedValueOnce({ data: { fulfilled: true }, error: null } as never);

    await bloodBroadcastService.createHospitalBroadcast({
      hospitalId: 'h1',
      patientName: '  Hasan  ',
      bloodGroup: 'A+',
      units: 2,
      broadcastMode: 'emergency',
      urgency: 'critical',
      durationMinutes: 60,
      emergencyReason: 'Accident / Trauma',
    });
    await bloodBroadcastService.confirmResponse('resp-1');
    await bloodFulfillmentService.confirmDonorDonation('resp-1', 'bank-1', 1);

    expect(supabase.rpc).toHaveBeenCalledWith(
      'create_hospital_blood_broadcast',
      expect.objectContaining({
        p_hospital_id: 'h1',
        p_patient_name: 'Hasan',
        p_blood_group: 'A+',
        p_emergency_reason: 'Accident / Trauma',
      }),
    );
    expect(supabase.rpc).toHaveBeenCalledWith('confirm_broadcast_donor_donation', {
      p_response_id: 'resp-1',
      p_bank_id: 'bank-1',
      p_units: 1,
    });
  });
});
