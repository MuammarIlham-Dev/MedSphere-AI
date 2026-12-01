import { supabase } from '@/lib/supabase';
import { unwrap, ApiError } from '@/lib/api';
import { publishEmergencyLocation } from '@/lib/emergencyAbly';
import { publishEmergencyRealtime } from './emergencyRealtime.service';
import { emergencyAgencyService } from './emergencyAgency.service';
import type { Emergency, EmergencyMedicalId } from '@/types';
import type {
  AmbulanceDispatchMission,
  EmergencyDispatch,
  EmergencyDispatchCandidate,
  MyAmbulance,
} from '@/types/emergency';

export type EmergencyWithMeta = Emergency & {
  silent_mode?: boolean;
  emergency_notes?: string | null;
};

export interface VerifiedErHospital {
  id: string;
  name: string;
  city: string | null;
  phone: string | null;
  beds_available: number;
  icu_available: number;
  emergency_capacity: number;
  er_diversion?: boolean;
  trauma_level?: number | null;
  lat?: number | null;
  lng?: number | null;
}

const safeRealtime = (action: Parameters<typeof publishEmergencyRealtime>[0], emergencyId: string) =>
  publishEmergencyRealtime(action, emergencyId).catch(() => undefined);

const getMyAmbulance = async (): Promise<MyAmbulance | null> => {
  const { data, error } = await supabase.rpc('get_my_ambulance');
  if (error) throw error;
  return (data?.[0] as MyAmbulance | undefined) ?? null;
};

export const emergencyService = {
  async triggerSOS(input: {
    lat: number;
    lng: number;
    type?: string;
    address?: string;
    city?: string;
    silentMode?: boolean;
    notes?: string;
  }): Promise<EmergencyWithMeta> {
    const uid = (await supabase.auth.getUser()).data.user?.id;
    if (!uid) throw new ApiError('AUTH', 'Not signed in');

    let emergency = await unwrap<EmergencyWithMeta>(
      supabase.rpc('trigger_emergency_sos', {
        p_lat: input.lat,
        p_lng: input.lng,
        p_type: input.type ?? 'medical',
        p_address: input.address ?? null,
        p_city: input.city ?? null,
      }),
    );

    if (input.silentMode || input.notes?.trim()) {
      emergency = await unwrap<EmergencyWithMeta>(
        supabase.rpc('set_emergency_silent_mode', {
          p_emergency_id: emergency.id,
          p_silent: Boolean(input.silentMode),
          p_notes: input.notes?.trim() || null,
        }),
      );
    }

    void safeRealtime('sos_created', emergency.id);
    return emergency;
  },

  get: (id: string) =>
    unwrap<EmergencyWithMeta>(supabase.from('emergencies').select('*').eq('id', id).single()),

  myActive: async () => {
    const uid = (await supabase.auth.getUser()).data.user?.id;
    if (!uid) throw new ApiError('AUTH', 'Not signed in');
    return unwrap<EmergencyWithMeta | null>(
      supabase
        .from('emergencies')
        .select('*')
        .eq('reporter_id', uid)
        .in('status', ['active', 'dispatched', 'on_scene', 'transporting', 'arrived'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    );
  },

  listActive: () =>
    unwrap<EmergencyWithMeta[]>(
      supabase.rpc('get_emergency_operator_feed'),
    ),

  getEmergencyMedicalId: async (emergencyId: string): Promise<EmergencyMedicalId | null> => {
    const rows = await unwrap<EmergencyMedicalId[]>(
      supabase.rpc('get_emergency_medical_id', { p_emergency_id: emergencyId }),
    );
    return rows[0] ?? null;
  },

  cancelMyEmergency: async (emergencyId: string, reason?: string): Promise<EmergencyWithMeta> => {
    const emergency = await unwrap<EmergencyWithMeta>(
      supabase.rpc('cancel_my_emergency', {
        p_emergency_id: emergencyId,
        p_reason: reason?.trim() || null,
      }),
    );
    void safeRealtime('status_changed', emergency.id);
    return emergency;
  },

  setEmergencySilentMode: async (
    emergencyId: string,
    silent: boolean,
    notes?: string,
  ): Promise<EmergencyWithMeta> => {
    const emergency = await unwrap<EmergencyWithMeta>(
      supabase.rpc('set_emergency_silent_mode', {
        p_emergency_id: emergencyId,
        p_silent: silent,
        p_notes: notes?.trim() || null,
      }),
    );
    void safeRealtime('status_changed', emergency.id);
    return emergency;
  },

  getDispatchCandidates: (emergencyId: string) =>
    unwrap<EmergencyDispatchCandidate[]>(
      supabase.rpc('get_emergency_dispatch_candidates', {
        p_emergency_id: emergencyId,
        p_limit: 8,
      }),
    ),

  getCurrentDispatch: async (emergencyId: string): Promise<EmergencyDispatch | null> => {
    const data = await unwrap<EmergencyDispatch | null>(
      supabase.rpc('get_emergency_operator_dispatch', { p_emergency_id: emergencyId }),
    );
    return data?.id && data?.ambulance_id && data?.status ? data : null;
  },

  dispatchNearest: async (emergencyId: string) => {
    const dispatch = await unwrap<EmergencyDispatch>(
      supabase.rpc('dispatch_nearest_ambulance', { p_emergency_id: emergencyId }),
    );
    void safeRealtime('dispatch_offered', emergencyId);
    return dispatch;
  },

  dispatchEmergencyAmbulance: async (emergencyId: string, ambulanceId: string) => {
    const dispatch = await unwrap<EmergencyDispatch>(
      supabase.rpc('dispatch_emergency_ambulance', {
        p_emergency_id: emergencyId,
        p_ambulance_id: ambulanceId,
      }),
    );
    void safeRealtime('dispatch_offered', emergencyId);
    return dispatch;
  },

  triggerEscalation: (emergencyId: string) =>
    emergencyAgencyService.escalate(emergencyId),

  acceptDispatch: async (dispatchId: string) => {
    const emergency = await unwrap<EmergencyWithMeta>(
      supabase.rpc('accept_emergency_dispatch', { p_dispatch_id: dispatchId }),
    );
    void safeRealtime('dispatch_accepted', emergency.id);
    return emergency;
  },

  declineDispatch: async (dispatchId: string) => {
    const result = await unwrap<EmergencyDispatch>(
      supabase.rpc('decline_emergency_dispatch', { p_dispatch_id: dispatchId }),
    );
    void safeRealtime('dispatch_declined', result.emergency_id);
    return result;
  },

  cancelDispatch: async (dispatchId: string, emergencyId: string) => {
    const result = await unwrap<EmergencyDispatch>(
      supabase.rpc('cancel_emergency_dispatch', { p_dispatch_id: dispatchId }),
    );
    void safeRealtime('dispatch_cancelled', emergencyId);
    return result;
  },

  updateStatus: async (emergencyId: string, status: Emergency['status']) => {
    const emergency = await unwrap<EmergencyWithMeta>(
      supabase.rpc('update_emergency_status', {
        p_emergency_id: emergencyId,
        p_status: status,
      }),
    );
    void safeRealtime('status_changed', emergency.id);
    return emergency;
  },

  getMyAmbulance,

  getMyDispatches: () =>
    unwrap<AmbulanceDispatchMission[]>(
      supabase.rpc('get_my_emergency_dispatches'),
    ),

  publishAmbulanceLocation: async (ambulanceId: string, lat: number, lng: number, persistToDb = false) => {
    await Promise.allSettled([
      publishEmergencyLocation(ambulanceId, lat, lng),
        ...(persistToDb
          ? [
              unwrap(
                supabase.rpc('update_ambulance_location', {
                  p_ambulance_id: ambulanceId,
                  p_lat: lat,
                  p_lng: lng,
                }),
              ),
            ]
          : []),
    ]);
  },

  listVerifiedErHospitals: (city?: string) =>
    unwrap<VerifiedErHospital[]>(supabase.rpc('list_verified_er_hospitals', { p_city: city ?? null })),

  assignEmergencyHospital: async (emergencyId: string, hospitalId: string) => {
    const emergency = await unwrap<EmergencyWithMeta>(
      supabase.rpc('assign_emergency_hospital', {
        p_emergency_id: emergencyId,
        p_hospital_id: hospitalId,
      }),
    );
    void safeRealtime('status_changed', emergency.id);
    return emergency;
  },

  hospitalIncomingEmergencies: () =>
    unwrap<EmergencyWithMeta[]>(supabase.rpc('get_hospital_incoming_emergencies')),
};
