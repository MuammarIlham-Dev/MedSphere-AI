import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hospitalClinicalService } from '@/services/hospitalClinical.service';
import { useUiStore } from '@/stores/uiStore';

const invalidate = (qc: ReturnType<typeof useQueryClient>, hospitalId?: string) => {
  void qc.invalidateQueries({ queryKey: ['hospital-appointment-queue', hospitalId] });
  void qc.invalidateQueries({ queryKey: ['hospital-admissions', hospitalId] });
  void qc.invalidateQueries({ queryKey: ['appointments'] });
};

export const useHospitalAppointmentQueue = (hospitalId?: string, includeVideo = true) =>
  useQuery({
    queryKey: ['hospital-appointment-queue', hospitalId, includeVideo],
    queryFn: () => hospitalClinicalService.queue(hospitalId!, includeVideo),
    enabled: !!hospitalId,
    refetchInterval: 20_000,
  });

const useHospitalClinicalMutation = <TVariables,>(fn: (v: TVariables) => Promise<unknown>, hospitalId?: string) => {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { invalidate(qc, hospitalId); toast('success', 'Appointment queue updated'); },
    onError: (error: Error) => toast('error', error.message),
  });
};

export const useHospitalConfirmAppointment = (hospitalId?: string) =>
  useHospitalClinicalMutation(({ appointmentId }: { appointmentId: string }) => hospitalClinicalService.confirm(appointmentId), hospitalId);

export const useHospitalCheckIn = (hospitalId?: string) =>
  useHospitalClinicalMutation(({ appointmentId }: { appointmentId: string }) => hospitalClinicalService.checkIn(appointmentId), hospitalId);

export const useHospitalNoShow = (hospitalId?: string) =>
  useHospitalClinicalMutation(({ appointmentId, reason }: { appointmentId: string; reason?: string }) => hospitalClinicalService.noShow(appointmentId, reason), hospitalId);

export const useWalkInTriageAppointment = (hospitalId?: string) => {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: { patientDhi: string; doctorId: string; acuityLevel: number; reason: string }) =>
      hospitalClinicalService.walkInTriage({ hospitalId: hospitalId!, ...input }),
    onSuccess: () => {
      invalidate(qc, hospitalId);
      void qc.invalidateQueries({ queryKey: ['queue'] });
      toast('success', 'Walk-in / ER triage appointment registered');
    },
    onError: (error: Error) => toast('error', error.message),
  });
};
