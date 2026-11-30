import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { organService, type OrganTransitStage } from '@/services/organ.service';
import { useUiStore } from '@/stores/uiStore';

export function useOrganMatches(status?: string) {
  return useQuery({ queryKey: ['organ-matches', status ?? 'all'], queryFn: () => organService.listMatches(status) });
}

export function useOrganStats() {
  return useQuery({ queryKey: ['organ-stats'], queryFn: organService.stats });
}

export function useOrganDonors(enabled = true) {
  return useQuery({ queryKey: ['organ-donors-list'], queryFn: organService.listDonors, enabled });
}

export function useTransplantSchedules(enabled = true) {
  return useQuery({ queryKey: ['transplant-schedules'], queryFn: organService.listTransplantSchedules, enabled });
}

export function useReviewMatch() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ id, approve, notes }: { id: string; approve: boolean; notes: string }) =>
      organService.review(id, approve, notes),
    onSuccess: (_d, v) => {
      toast('success', v.approve ? 'Match accepted — proceed to clinical scheduling' : 'Match rejected');
      void qc.invalidateQueries({ queryKey: ['organ-matches'] });
      void qc.invalidateQueries({ queryKey: ['organ-stats'] });
    },
  });
}

export function useRunMatching() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: organService.runMatching,
    onSuccess: (count) => {
      toast('success', `Generated ${count} compatibility match proposal(s)`);
      void qc.invalidateQueries({ queryKey: ['organ-matches'] });
      void qc.invalidateQueries({ queryKey: ['organ-stats'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Matching engine failed'),
  });
}

export function useGrantDonorConsent() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ donorId, fileId, notes }: { donorId: string; fileId?: string | null; notes?: string }) =>
      organService.grantDonorConsent(donorId, fileId, notes),
    onSuccess: () => {
      toast('success', 'Donor consent verified and granted');
      void qc.invalidateQueries({ queryKey: ['organ-donors-list'] });
      void qc.invalidateQueries({ queryKey: ['organ-stats'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to grant consent'),
  });
}

export function useCreateTransplantSchedule() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: organService.createTransplantSchedule,
    onSuccess: () => {
      toast('success', 'Transplant surgery scheduled');
      void qc.invalidateQueries({ queryKey: ['transplant-schedules'] });
      void qc.invalidateQueries({ queryKey: ['organ-matches'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to schedule transplant'),
  });
}

export function useUpdateTransplantSchedule() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: organService.updateTransplantSchedule,
    onSuccess: () => {
      toast('success', 'Transplant schedule updated');
      void qc.invalidateQueries({ queryKey: ['transplant-schedules'] });
      void qc.invalidateQueries({ queryKey: ['organ-stats'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to update schedule'),
  });
}

export function useOrganDonorProfile() {
  return useQuery({ queryKey: ['organ-donor-profile'], queryFn: organService.getOrganDonorProfile });
}

export function useRegisterDonor() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: organService.registerDonor,
    onSuccess: () => {
      toast('success', 'Donor registration submitted');
      void qc.invalidateQueries({ queryKey: ['organ-donor-profile'] });
      void qc.invalidateQueries({ queryKey: ['organ-donors-list'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Registration failed'),
  });
}

export function useWithdrawOrganConsent() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: organService.withdrawConsent,
    onSuccess: () => {
      toast('success', 'Consent withdrawn successfully');
      void qc.invalidateQueries({ queryKey: ['organ-donor-profile'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Action failed'),
  });
}

export function useRegisterRecipient() {
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: organService.registerRecipient,
    onSuccess: () => toast('success', 'Recipient added to waiting list'),
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Registration failed'),
  });
}

export function useVerifiedHospitals(enabled = true) {
  return useQuery({
    queryKey: ['verified-hospitals'],
    queryFn: organService.listVerifiedHospitals,
    enabled,
  });
}

export function useUpdateOrganTransit() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: { matchId: string; stage: OrganTransitStage; procuredAt?: string | null; notes?: string | null }) =>
      organService.updateTransit(input),
    onSuccess: () => {
      toast('success', 'Organ chain-of-custody transit updated');
      void qc.invalidateQueries({ queryKey: ['organ-matches'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to update transit status'),
  });
}
