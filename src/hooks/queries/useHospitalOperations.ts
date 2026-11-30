import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  hospitalOperationsService,
  type DischargeSummaryPayload,
  type ScheduleProcedureInput,
} from '@/services/hospitalOperations.service';
import { useUiStore } from '@/stores/uiStore';

const invalidate = (qc: ReturnType<typeof useQueryClient>, hospitalId?: string) => {
  for (const key of [
    'hospital-beds',
    'hospital-bed-requests',
    'hospital-bed-reservations',
    'hospital-admissions',
    'hospital-clinicians',
    'hospital-affiliation-requests',
    'hospital-procedures',
    'my-hospital',
  ]) {
    void qc.invalidateQueries({ queryKey: [key, hospitalId] });
  }
  void qc.invalidateQueries({ queryKey: ['my-hospital'] });
};

export const useHospitalClinicians = (hospitalId?: string) =>
  useQuery({
    queryKey: ['hospital-clinicians', hospitalId],
    queryFn: () => hospitalOperationsService.clinicians(hospitalId!),
    enabled: !!hospitalId,
    staleTime: 60_000,
  });

const useHospitalMutation = <TVariables, TResult>(
  mutationFn: (variables: TVariables) => Promise<TResult>,
  hospitalId?: string,
  message = 'Hospital inpatient workflow updated',
) => {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn,
    onSuccess: () => {
      invalidate(qc, hospitalId);
      toast('success', message);
    },
    onError: (error: Error) => toast('error', error.message),
  });
};

export const useRejectBedRequest = (hospitalId?: string) =>
  useHospitalMutation(
    ({ requestId, notes }: { requestId: string; notes?: string }) => hospitalOperationsService.rejectBedRequest(requestId, notes),
    hospitalId,
  );

export const useAssignAdmissionDoctor = (hospitalId?: string) =>
  useHospitalMutation(
    ({ admissionId, doctorId }: { admissionId: string; doctorId: string | null }) => hospitalOperationsService.assignAdmissionDoctor(admissionId, doctorId),
    hospitalId,
  );

export const useTransferAdmission = (hospitalId?: string) =>
  useHospitalMutation(
    ({ admissionId, targetBedId, reason, notes }: { admissionId: string; targetBedId: string; reason: string; notes?: string }) =>
      hospitalOperationsService.transferAdmission(admissionId, targetBedId, reason, notes),
    hospitalId,
  );

export const useDischargeInpatient = (hospitalId?: string) =>
  useHospitalMutation(
    ({
      admissionId,
      notes,
      summary,
      stayFeeBdt,
    }: {
      admissionId: string;
      notes?: string;
      summary?: DischargeSummaryPayload;
      stayFeeBdt?: number;
    }) => hospitalOperationsService.dischargeAdmission(admissionId, notes, summary, stayFeeBdt),
    hospitalId,
    'Inpatient discharged and bed moved to cleaning',
  );

export const useHospitalAffiliationRequests = (hospitalId?: string) =>
  useQuery({
    queryKey: ['hospital-affiliation-requests', hospitalId],
    queryFn: () => hospitalOperationsService.affiliationRequests(hospitalId!),
    enabled: !!hospitalId,
    refetchInterval: 20_000,
  });

export const useReviewHospitalAffiliation = (hospitalId?: string) => {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ requestId, approve, notes }: { requestId: string; approve: boolean; notes?: string }) =>
      hospitalOperationsService.reviewAffiliation(requestId, approve, notes),
    onSuccess: (_data, vars) => {
      invalidate(qc, hospitalId);
      void qc.invalidateQueries({ queryKey: ['my-doctor'] });
      void qc.invalidateQueries({ queryKey: ['doctor-affiliation-requests'] });
      toast('success', vars.approve ? 'Doctor affiliation approved' : 'Doctor affiliation declined');
    },
    onError: (error: Error) => toast('error', error.message),
  });
};

export const useHospitalProcedures = (hospitalId?: string) =>
  useQuery({
    queryKey: ['hospital-procedures', hospitalId],
    queryFn: () => hospitalOperationsService.procedureSchedules(hospitalId!),
    enabled: !!hospitalId,
    refetchInterval: 20_000,
  });

export const useScheduleHospitalProcedure = (hospitalId?: string) =>
  useHospitalMutation(
    (input: Omit<ScheduleProcedureInput, 'hospitalId'>) =>
      hospitalOperationsService.scheduleProcedure({ hospitalId: hospitalId!, ...input }),
    hospitalId,
    'OR / procedure scheduled',
  );

export const useHospitalAllLabOrders = (hospitalId?: string) =>
  useQuery({
    queryKey: ['hospital-all-lab-orders', hospitalId],
    queryFn: () => hospitalOperationsService.allLabOrders(hospitalId!),
    enabled: !!hospitalId,
    refetchInterval: 20_000,
  });
