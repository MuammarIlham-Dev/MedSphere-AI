import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  doctorService,
  type AddInpatientCareEntryInput,
  type DoctorDischargeInput,
} from '@/services/doctor.service';
import { useUiStore } from '@/stores/uiStore';
import type { DoctorSearchFilters, Urgency } from '@/types';

export function useDoctorSearch(filters: DoctorSearchFilters) {
  return useQuery({
    queryKey: ['doctors', filters],
    queryFn: () => doctorService.search(filters),
    placeholderData: keepPreviousData,
  });
}

export function useDoctorSlots(doctorId: string | undefined, dateISO: string) {
  return useQuery({
    queryKey: ['slots', doctorId, dateISO],
    queryFn: () => doctorService.slots(doctorId!, dateISO),
    enabled: !!doctorId,
  });
}

export function useMyDoctor(profileId?: string) {
  return useQuery({
    queryKey: ['my-doctor', profileId],
    queryFn: () => doctorService.getMyDoctor(profileId!),
    enabled: !!profileId,
  });
}

export function useMyHospitalAffiliationRequests(doctorId?: string) {
  return useQuery({
    queryKey: ['doctor-affiliation-requests', doctorId],
    queryFn: () => doctorService.myAffiliationRequests(doctorId!),
    enabled: !!doctorId,
  });
}

export function useRequestHospitalAffiliation() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ hospitalId, notes }: { hospitalId: string; notes?: string }) =>
      doctorService.requestHospitalAffiliation(hospitalId, notes),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['doctor-affiliation-requests'] });
      void qc.invalidateQueries({ queryKey: ['hospital-affiliation-requests'] });
      toast('success', 'Hospital affiliation request submitted');
    },
    onError: (error: Error) => toast('error', error.message),
  });
}

export function useDoctorInpatientAdmissions(enabled = true) {
  return useQuery({
    queryKey: ['doctor-inpatient-admissions'],
    queryFn: doctorService.inpatientAdmissions,
    enabled,
    refetchInterval: 20_000,
  });
}

export function useInpatientCareEntries(admissionId?: string) {
  return useQuery({
    queryKey: ['inpatient-care-entries', admissionId],
    queryFn: () => doctorService.inpatientCareEntries(admissionId!),
    enabled: !!admissionId,
  });
}

export function useAddInpatientCareEntry() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: AddInpatientCareEntryInput) => doctorService.addInpatientCareEntry(input),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['inpatient-care-entries', vars.admissionId] });
      toast('success', 'Inpatient care entry logged');
    },
    onError: (error: Error) => toast('error', error.message),
  });
}

export function useCreateInpatientLabOrder() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: { admissionId: string; labId: string; priority: Urgency; testIds: string[] }) =>
      doctorService.createInpatientLabOrder(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['hospital-all-lab-orders'] });
      toast('success', 'Inpatient lab order submitted');
    },
    onError: (error: Error) => toast('error', error.message),
  });
}

export function useDoctorDischargeInpatient() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: DoctorDischargeInput) => doctorService.dischargeInpatient(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['doctor-inpatient-admissions'] });
      void qc.invalidateQueries({ queryKey: ['hospital-admissions'] });
      void qc.invalidateQueries({ queryKey: ['hospital-beds'] });
      void qc.invalidateQueries({ queryKey: ['ehr'] });
      toast('success', 'Inpatient discharged with structured summary');
    },
    onError: (error: Error) => toast('error', error.message),
  });
}
