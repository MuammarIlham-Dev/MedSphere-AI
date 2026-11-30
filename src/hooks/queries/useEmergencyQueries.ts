import * as Ably from 'ably';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authorizeEmergencyAbly, emergencyChannel } from '@/lib/emergencyAbly';
import { emergencyService } from '@/services/emergency.service';
import { useUiStore } from '@/stores/uiStore';

export function useSOS() {
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: emergencyService.triggerSOS,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['emergency', 'active'] }); },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'SOS failed — call local emergency number'),
  });
}

export function useEmergency(id: string | undefined) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['emergency', id],
    queryFn: () => emergencyService.get(id!),
    enabled: !!id,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    if (!id) return;
    const ch = emergencyChannel(`sos:emergency:${id}`);
    const onUpdate = () => { void qc.invalidateQueries({ queryKey: ['emergency', id] }); };
    Promise.resolve(ch.subscribe('emergency:update', onUpdate)).catch(() => undefined);
    return () => { Promise.resolve(ch.unsubscribe('emergency:update', onUpdate)).catch(() => undefined); };
  }, [id, qc]);

  return query;
}

export function useActiveEmergency() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['emergency', 'active'],
    queryFn: () => emergencyService.myActive(),
    refetchInterval: 30_000,
  });

  useEffect(() => {
    const id = query.data?.id;
    if (!id) return;
    const ch = emergencyChannel(`sos:emergency:${id}`);
    const onUpdate = () => {
      void qc.invalidateQueries({ queryKey: ['emergency', 'active'] });
      void qc.invalidateQueries({ queryKey: ['emergency', id] });
    };
    Promise.resolve(ch.subscribe('emergency:update', onUpdate)).catch(() => undefined);
    return () => { Promise.resolve(ch.unsubscribe('emergency:update', onUpdate)).catch(() => undefined); };
  }, [query.data?.id, qc]);

  return query;
}

export function useEmergencyMedicalId(emergencyId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['emergency-medical-id', emergencyId],
    queryFn: () => emergencyService.getEmergencyMedicalId(emergencyId!),
    enabled: Boolean(emergencyId) && enabled,
    staleTime: 30_000,
  });
}

export function useCancelMyEmergency() {
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ emergencyId, reason }: { emergencyId: string; reason?: string }) =>
      emergencyService.cancelMyEmergency(emergencyId, reason),
    onSuccess: (_data, vars) => {
      toast('success', 'Emergency SOS cancelled.');
      void qc.invalidateQueries({ queryKey: ['emergency', 'active'] });
      void qc.invalidateQueries({ queryKey: ['emergency', vars.emergencyId] });
      void qc.invalidateQueries({ queryKey: ['active-emergencies'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to cancel SOS'),
  });
}

export function useSetEmergencySilentMode() {
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ emergencyId, silent, notes }: { emergencyId: string; silent: boolean; notes?: string }) =>
      emergencyService.setEmergencySilentMode(emergencyId, silent, notes),
    onSuccess: (_data, vars) => {
      toast('success', vars.silent ? 'Silent SOS discreet mode enabled' : 'Silent SOS updated');
      void qc.invalidateQueries({ queryKey: ['emergency', 'active'] });
      void qc.invalidateQueries({ queryKey: ['emergency', vars.emergencyId] });
      void qc.invalidateQueries({ queryKey: ['emergency-medical-id', vars.emergencyId] });
      void qc.invalidateQueries({ queryKey: ['active-emergencies'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to update silent mode'),
  });
}

export function useAmbulanceTrack(ambulanceId: string | undefined) {
  const [loc, setLoc] = useState<{ lat: number; lng: number; at: string } | null>(null);

  useEffect(() => {
    if (!ambulanceId) {
      setLoc(null);
      return;
    }

    let active = true;
    const ch = emergencyChannel(`track:ambulance:${ambulanceId}`);
    const onLoc = (msg: Ably.Message) => {
      const data = msg.data as { ambulanceId: string; lat: number; lng: number; at: string };
      if (data.ambulanceId === ambulanceId) {
        setLoc({ lat: data.lat, lng: data.lng, at: data.at });
      }
    };

    void (async () => {
      try {
        // Re-authenticate first so citizen tokens gain only the newly assigned ambulance channel.
        await authorizeEmergencyAbly();
        if (active) await ch.subscribe('track:loc', onLoc);
      } catch {
        // The 30s emergency query remains the recovery path if realtime authorization is unavailable.
      }
    })();

    return () => {
      active = false;
      Promise.resolve(ch.unsubscribe('track:loc', onLoc)).catch(() => undefined);
    };
  }, [ambulanceId]);

  return loc;
}

export function useEmergencyDispatchCandidates(emergencyId: string | undefined) {
  return useQuery({
    queryKey: ['emergency-dispatch-candidates', emergencyId],
    queryFn: () => emergencyService.getDispatchCandidates(emergencyId!),
    enabled: !!emergencyId,
    staleTime: 5_000,
    refetchInterval: 15_000,
  });
}

export function useEmergencyCurrentDispatch(emergencyId: string | undefined) {
  return useQuery({
    queryKey: ['emergency-current-dispatch', emergencyId],
    queryFn: () => emergencyService.getCurrentDispatch(emergencyId!),
    enabled: !!emergencyId,
    staleTime: 5_000,
    refetchInterval: 10_000,
  });
}

export function useMyAmbulance() {
  return useQuery({
    queryKey: ['my-ambulance'],
    queryFn: emergencyService.getMyAmbulance,
    staleTime: 30_000,
    refetchInterval: 30_000,
  });
}

export function useMyEmergencyDispatches(ambulanceId?: string) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['my-emergency-dispatches'],
    queryFn: emergencyService.getMyDispatches,
    refetchInterval: 15_000,
  });

  useEffect(() => {
    if (!ambulanceId) return;
    const ch = emergencyChannel(`sos:ambulance:${ambulanceId}`);
    const onUpdate = () => { void qc.invalidateQueries({ queryKey: ['my-emergency-dispatches'] }); };
    void ch.subscribe('emergency:update', onUpdate);
    return () => { void ch.unsubscribe('emergency:update', onUpdate); };
  }, [ambulanceId, qc]);

  return query;
}

export function useDispatchNearest() {
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: emergencyService.dispatchNearest,
    onSuccess: (_d, emergencyId) => {
      toast('success', 'Nearest available ambulance offered to the driver.');
      void qc.invalidateQueries({ queryKey: ['active-emergencies'] });
      void qc.invalidateQueries({ queryKey: ['emergency-current-dispatch', emergencyId] });
      void qc.invalidateQueries({ queryKey: ['emergency-dispatch-candidates', emergencyId] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Dispatch failed'),
  });
}

export function useDispatchSpecificAmbulance() {
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ emergencyId, ambulanceId }: { emergencyId: string; ambulanceId: string }) =>
      emergencyService.dispatchEmergencyAmbulance(emergencyId, ambulanceId),
    onSuccess: (_d, vars) => {
      toast('success', 'Selected ambulance unit offered to the driver.');
      void qc.invalidateQueries({ queryKey: ['active-emergencies'] });
      void qc.invalidateQueries({ queryKey: ['emergency-current-dispatch', vars.emergencyId] });
      void qc.invalidateQueries({ queryKey: ['emergency-dispatch-candidates', vars.emergencyId] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unit dispatch failed'),
  });
}

export function useTriggerEscalation() {
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (emergencyId: string) => emergencyService.triggerEscalation(emergencyId),
    onSuccess: (count, emergencyId) => {
      toast(
        count > 0 ? 'success' : 'info',
        count > 0
          ? `Escalated ${count} expired agency offer${count === 1 ? '' : 's'} to backup units.`
          : 'No expired agency offers require escalation.',
      );
      void qc.invalidateQueries({ queryKey: ['emergency-agency-dispatches', emergencyId] });
      void qc.invalidateQueries({ queryKey: ['active-emergencies'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Escalation check failed'),
  });
}

export function useCancelEmergencyDispatch() {
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ dispatchId, emergencyId }: { dispatchId: string; emergencyId: string }) =>
      emergencyService.cancelDispatch(dispatchId, emergencyId),
    onSuccess: () => {
      toast('success', 'Dispatch offer cancelled and ambulance released.');
      void qc.invalidateQueries({ queryKey: ['active-emergencies'] });
      void qc.invalidateQueries({ queryKey: ['emergency-dispatch-candidates'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to cancel dispatch'),
  });
}

export function useDriverDispatchAction() {
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { action: 'accept' | 'decline'; dispatchId: string }) =>
      input.action === 'accept'
        ? emergencyService.acceptDispatch(input.dispatchId)
        : emergencyService.declineDispatch(input.dispatchId),
    onSuccess: () => {
      toast('success', 'Dispatch updated.');
      void qc.invalidateQueries({ queryKey: ['my-emergency-dispatches'] });
      void qc.invalidateQueries({ queryKey: ['my-ambulance'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Dispatch action failed'),
  });
}

export function useEmergencyStatusAction() {
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ emergencyId, status }: { emergencyId: string; status: 'on_scene' | 'transporting' | 'arrived' | 'resolved' | 'cancelled' }) =>
      emergencyService.updateStatus(emergencyId, status),
    onSuccess: () => {
      toast('success', 'Emergency status updated.');
      void qc.invalidateQueries({ queryKey: ['my-emergency-dispatches'] });
      void qc.invalidateQueries({ queryKey: ['my-ambulance'] });
      void qc.invalidateQueries({ queryKey: ['active-emergencies'] });
      void qc.invalidateQueries({ queryKey: ['emergency', 'active'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Status update failed'),
  });
}

export function useVerifiedErHospitals(city?: string, enabled = true) {
  return useQuery({
    queryKey: ['verified-er-hospitals', city ?? 'all'],
    queryFn: () => emergencyService.listVerifiedErHospitals(city),
    enabled,
    staleTime: 30_000,
  });
}

export function useAssignEmergencyHospital() {
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ emergencyId, hospitalId }: { emergencyId: string; hospitalId: string }) =>
      emergencyService.assignEmergencyHospital(emergencyId, hospitalId),
    onSuccess: () => {
      toast('success', 'Receiving hospital ER notified');
      void qc.invalidateQueries({ queryKey: ['active-emergencies'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to assign hospital ER'),
  });
}

export function useHospitalIncomingEmergencies(enabled = true) {
  return useQuery({
    queryKey: ['hospital-incoming-emergencies'],
    queryFn: emergencyService.hospitalIncomingEmergencies,
    enabled,
    refetchInterval: 20_000,
  });
}
