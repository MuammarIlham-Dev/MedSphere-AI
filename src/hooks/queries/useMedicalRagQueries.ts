import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  medicalRagService,
  type IntakePatch,
  type RagExportFormat,
  type VerifiedAnswer,
} from '@/services/medicalRag.service';
import { useUiStore } from '@/stores/uiStore';

export function useMedicalRagHealth() {
  return useQuery({
    queryKey: ['medical-rag', 'health'],
    queryFn: () => medicalRagService.checkHealth(),
    retry: false,
    staleTime: 30_000,
  });
}

export function useMedicalRagSessions(enabled = true) {
  return useQuery({
    queryKey: ['medical-rag', 'sessions'],
    queryFn: () => medicalRagService.listSessions(),
    enabled,
  });
}

export function useStartMedicalSession() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      dependentId?: string | null;
      subjectLabel?: string;
      initialMessage?: string;
      intakePatch?: IntakePatch;
    }) => medicalRagService.startSession(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['medical-rag', 'sessions'] });
    },
    onError: (err: Error) => {
      toast('error', err.message);
    },
  });
}

export function useSendMedicalTurn() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      sessionId: string;
      message: string;
      intakePatch?: IntakePatch;
      telehealthOnly?: boolean;
    }) => medicalRagService.sendTurn(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['medical-rag', 'sessions'] });
    },
    onError: (err: Error) => {
      toast('error', err.message);
    },
  });
}

export function useExtractMedicalReport() {
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: { file: File; sessionId?: string | null }) =>
      medicalRagService.extractReport(input),
    onError: (err: Error) => {
      toast('error', err.message);
    },
  });
}

export function useExportPreVisitReport() {
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: { verifiedAnswer: VerifiedAnswer; format: RagExportFormat; title?: string }) =>
      medicalRagService.exportReport(input),
    onError: (err: Error) => {
      toast('error', err.message);
    },
  });
}

export function useAvailableCities() {
  return useQuery({
    queryKey: ['medical-rag', 'cities'],
    queryFn: () => medicalRagService.listAvailableCities(),
    staleTime: 5 * 60_000,
  });
}

export function useMatchedMedsphereDoctors(
  specialties: string[],
  opts: { city?: string | null; telehealthOnly: boolean },
  enabled = true,
) {
  return useQuery({
    queryKey: ['medical-rag', 'matched-doctors', specialties, opts.city ?? 'All', opts.telehealthOnly],
    queryFn: () =>
      medicalRagService.findMedsphereDoctorsForSpecialties(specialties, {
        city: opts.city,
        telehealthOnly: opts.telehealthOnly,
        limit: 6,
      }),
    enabled: enabled && specialties.length > 0,
  });
}
