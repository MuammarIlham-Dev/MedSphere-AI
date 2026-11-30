import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hospitalService } from '@/services/hospital.service';
import { useUiStore } from '@/stores/uiStore';

export function useMyHospital(profileId?: string) {
  return useQuery({
    queryKey: ['my-hospital', profileId],
    queryFn: () => hospitalService.getMyHospital(profileId!),
    enabled: !!profileId,
  });
}

export function useHospitalsByCity(city: string) {
  return useQuery({
    queryKey: ['hospitals', city],
    queryFn: () => hospitalService.getHospitalsByCity(city),
  });
}

export function useHospitalCities() {
  return useQuery({
    queryKey: ['hospital-cities'],
    queryFn: hospitalService.getCities,
  });
}

export function useHospitalDepartments(hospitalId?: string) {
  return useQuery({
    queryKey: ['hospital-departments', hospitalId ?? 'all'],
    queryFn: () => hospitalService.getDepartments(hospitalId),
  });
}

export function useSetHospitalErStatus() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({
      hospitalId,
      erDiversion,
      traumaLevel,
    }: {
      hospitalId: string;
      erDiversion: boolean;
      traumaLevel?: number | null;
    }) => hospitalService.setHospitalErStatus(hospitalId, erDiversion, traumaLevel),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['my-hospital'] });
      void qc.invalidateQueries({ queryKey: ['hospitals'] });
      void qc.invalidateQueries({ queryKey: ['verified-er-hospitals'] });
      toast('success', 'ER status and trauma level updated');
    },
    onError: (error: Error) => toast('error', error.message),
  });
}
