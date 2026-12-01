import { describe, it, expect, vi, beforeEach } from 'vitest';
import { emergencyService } from './emergency.service';
import { supabase } from '@/lib/supabase';
import { publishEmergencyRealtime } from './emergencyRealtime.service';
import { publishEmergencyLocation } from '@/lib/emergencyAbly';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: {
      getUser: vi.fn(),
    }
  }
}));

vi.mock('./emergencyRealtime.service', () => ({
  publishEmergencyRealtime: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/emergencyAbly', () => ({
  publishEmergencyLocation: vi.fn().mockResolvedValue(undefined),
}));

describe('emergency.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('triggerSOS persists emergency via RPC and broadcasts to Ably', async () => {
    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null } as never);
    
    const mockEmergency = { id: 'em-1', reporter_id: 'u1', lat: 10, lng: 20, type: 'medical' };
    vi.mocked(supabase.rpc).mockResolvedValue({ data: mockEmergency, error: null } as never);

    const result = await emergencyService.triggerSOS({ lat: 10, lng: 20, city: 'Dhaka' });

    expect(supabase.rpc).toHaveBeenCalledWith('trigger_emergency_sos', {
      p_lat: 10,
      p_lng: 20,
      p_type: 'medical',
      p_address: null,
      p_city: 'Dhaka',
    });

    expect(publishEmergencyRealtime).toHaveBeenCalledWith('sos_created', 'em-1');
    expect(result).toEqual(mockEmergency);
  });

  it('routes dispatch, status transitions, and live ambulance telemetry through scoped RPCs', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: [{ id: 'em-1' }], error: null } as never)
      .mockResolvedValueOnce({ data: [{ ambulance_id: 'amb-1' }], error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'disp-1' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'em-1', status: 'dispatched' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'em-1', status: 'arrived' }, error: null } as never)
      .mockResolvedValueOnce({ data: null, error: null } as never);

    expect(await emergencyService.listActive()).toHaveLength(1);
    await emergencyService.getDispatchCandidates('em-1');
    await emergencyService.dispatchNearest('em-1');
    await emergencyService.acceptDispatch('disp-1');
    await emergencyService.updateStatus('em-1', 'arrived');
    await emergencyService.publishAmbulanceLocation('amb-1', 23.81, 90.41, true);

    expect(publishEmergencyLocation).toHaveBeenCalledWith('amb-1', 23.81, 90.41);
    expect(supabase.rpc).toHaveBeenCalledWith('update_ambulance_location', {
      p_ambulance_id: 'amb-1',
      p_lat: 23.81,
      p_lng: 90.41,
    });
  });

  it('lists verified ER hospitals, assigns hospital with ER pre-alert broadcast, and fetches incoming cases', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({
        data: [{ id: 'hosp-1', name: 'Dhaka Medical', city: 'Dhaka', phone: null, beds_available: 12, icu_available: 3, emergency_capacity: 20 }],
        error: null,
      } as never)
      .mockResolvedValueOnce({ data: { id: 'em-1', assigned_hospital_id: 'hosp-1', status: 'transporting' }, error: null } as never)
      .mockResolvedValueOnce({ data: [{ id: 'em-1', assigned_hospital_id: 'hosp-1' }], error: null } as never);

    const hospitals = await emergencyService.listVerifiedErHospitals('Dhaka');
    expect(hospitals).toHaveLength(1);
    expect(supabase.rpc).toHaveBeenCalledWith('list_verified_er_hospitals', { p_city: 'Dhaka' });

    const assigned = await emergencyService.assignEmergencyHospital('em-1', 'hosp-1');
    expect(assigned.assigned_hospital_id).toBe('hosp-1');
    expect(supabase.rpc).toHaveBeenCalledWith('assign_emergency_hospital', {
      p_emergency_id: 'em-1',
      p_hospital_id: 'hosp-1',
    });
    expect(publishEmergencyRealtime).toHaveBeenCalledWith('status_changed', 'em-1');

    const incoming = await emergencyService.hospitalIncomingEmergencies();
    expect(incoming).toHaveLength(1);
    expect(supabase.rpc).toHaveBeenCalledWith('get_hospital_incoming_emergencies');
  });

  it('supports silent SOS flags, Medical ID retrieval, accidental cancellation, specific ambulance dispatch, and escalation', async () => {
    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null } as never);

    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: { id: 'em-2', reporter_id: 'u1', type: 'police', status: 'active' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'em-2', silent_mode: true, emergency_notes: 'Cannot speak' }, error: null } as never)
      .mockResolvedValueOnce({
        data: [{ emergency_id: 'em-2', full_name: 'Nadia', blood_group: 'O+', allergies: ['Penicillin'], chronic_conditions: [], emergency_contacts: [], silent_mode: true, emergency_notes: 'Cannot speak' }],
        error: null,
      } as never)
      .mockResolvedValueOnce({ data: { id: 'disp-2', emergency_id: 'em-2', ambulance_id: 'amb-7', status: 'offered' }, error: null } as never)
      .mockResolvedValueOnce({ data: 2, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'em-2', status: 'cancelled' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'em-2', silent_mode: false, emergency_notes: 'Updated note' }, error: null } as never);

    const silentCreated = await emergencyService.triggerSOS({
      lat: 23.75,
      lng: 90.39,
      type: 'police',
      silentMode: true,
      notes: 'Cannot speak',
    });
    expect(silentCreated.silent_mode).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('set_emergency_silent_mode', {
      p_emergency_id: 'em-2',
      p_silent: true,
      p_notes: 'Cannot speak',
    });

    const medId = await emergencyService.getEmergencyMedicalId('em-2');
    expect(medId?.blood_group).toBe('O+');
    expect(medId?.allergies).toEqual(['Penicillin']);
    expect(supabase.rpc).toHaveBeenCalledWith('get_emergency_medical_id', { p_emergency_id: 'em-2' });

    const specificDispatch = await emergencyService.dispatchEmergencyAmbulance('em-2', 'amb-7');
    expect(specificDispatch.ambulance_id).toBe('amb-7');
    expect(supabase.rpc).toHaveBeenCalledWith('dispatch_emergency_ambulance', {
      p_emergency_id: 'em-2',
      p_ambulance_id: 'amb-7',
    });
    expect(publishEmergencyRealtime).toHaveBeenCalledWith('dispatch_offered', 'em-2');

    const escalatedCount = await emergencyService.triggerEscalation('em-2');
    expect(escalatedCount).toBe(2);
    expect(supabase.rpc).toHaveBeenCalledWith('escalate_expired_emergency_agency_dispatches', {
      p_emergency_id: 'em-2',
    });
    expect(publishEmergencyRealtime).toHaveBeenCalledWith('agency_dispatches_changed', 'em-2');

    const cancelled = await emergencyService.cancelMyEmergency('em-2', 'Pocket dial');
    expect(cancelled.status).toBe('cancelled');
    expect(supabase.rpc).toHaveBeenCalledWith('cancel_my_emergency', {
      p_emergency_id: 'em-2',
      p_reason: 'Pocket dial',
    });
    expect(publishEmergencyRealtime).toHaveBeenCalledWith('status_changed', 'em-2');

    const updatedSilent = await emergencyService.setEmergencySilentMode('em-2', false, 'Updated note');
    expect(updatedSilent.silent_mode).toBe(false);
  });

  it('normalizes an all-null composite record from get_emergency_operator_dispatch to null', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({
      data: {
        id: null,
        emergency_id: null,
        ambulance_id: null,
        operator_id: null,
        driver_id: null,
        status: null,
        distance_km: null,
        offered_at: null,
        responded_at: null,
        accepted_at: null,
        declined_at: null,
        completed_at: null,
        created_at: null,
      },
      error: null,
    } as never);

    const current = await emergencyService.getCurrentDispatch('em-3');
    expect(current).toBeNull();
  });
});
