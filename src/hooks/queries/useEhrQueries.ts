import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useUiStore } from '@/stores/uiStore';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import { ehrService } from '@/services/ehr.service';
import { useAuthStore } from '@/stores/authStore';
import type { BloodGroup, Gender, InsuranceClaim, PatientDependent, PaymentTransaction, Urgency } from '@/types';

export function useMyMedicalRecords() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({
    queryKey: ['my-medical-records', profile?.id],
    queryFn: () => ehrService.records(profile!.id),
    enabled: !!profile?.id,
  });
}

export function useMyLabReports() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({
    queryKey: ['my-lab-reports', profile?.id],
    queryFn: () => ehrService.labReports(profile!.id),
    enabled: !!profile?.id,
  });
}

export function useLabReportHistory(reportId?: string) {
  return useQuery({
    queryKey: ['lab-report-history', reportId],
    queryFn: () => ehrService.labReportHistory(reportId!),
    enabled: !!reportId,
  });
}

interface PrescriptionItemRecord {
  id: string;
  medicine_id: string;
  medicine?: { name: string | null; generic_name?: string | null };
  dosage: string;
  frequency: string;
  duration_days: number;
  instructions?: string | null;
}

interface PrescriptionRpcRow {
  id: string;
  appointment_id: string | null;
  patient_id: string;
  doctor_id: string;
  status: string;
  notes: string | null;
  created_at: string;
  doctor_name: string | null;
  doctor_specialty: string | null;
  items: PrescriptionItemRecord[] | null;
}

export interface PatientPrescription {
  id: string;
  appointment_id: string | null;
  patient_id: string;
  doctor_id: string;
  status: string;
  notes: string | null;
  created_at: string;
  doctor?: { full_name: string; specialty: string };
  items: PrescriptionItemRecord[];
}

export function useMyPrescriptions() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({
    queryKey: ['my-prescriptions', profile?.id],
    queryFn: async (): Promise<PatientPrescription[]> => {
      const data = await unwrap<PrescriptionRpcRow[]>(supabase.rpc('get_my_prescriptions'));
      return (data ?? []).map((d) => ({
        id: d.id,
        appointment_id: d.appointment_id,
        patient_id: d.patient_id,
        doctor_id: d.doctor_id,
        status: d.status,
        notes: d.notes,
        created_at: d.created_at,
        doctor: d.doctor_name
          ? {
              full_name: d.doctor_name,
              specialty: d.doctor_specialty ?? 'Medical care',
            }
          : undefined,
        items: Array.isArray(d.items) ? d.items : [],
      }));
    },
    enabled: !!profile?.id,
  });
}


export function useMyPrescriptionShares() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({ queryKey: ['my-prescription-shares', profile?.id], queryFn: () => ehrService.prescriptionShares(profile!.id), enabled: !!profile?.id });
}

export function useVerifiedPharmacies() {
  return useQuery({ queryKey: ['verified-pharmacies'], queryFn: ehrService.pharmacies, staleTime: 60_000 });
}

export function useSharePrescription() {
  const qc = useQueryClient(); const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ prescriptionId, pharmacyId, deliveryRequested }: { prescriptionId: string; pharmacyId: string; deliveryRequested?: boolean }) =>
      ehrService.sharePrescription(prescriptionId, pharmacyId, deliveryRequested),
    onSuccess: () => { toast('success', 'Prescription shared with pharmacy'); void qc.invalidateQueries({ queryKey: ['my-prescription-shares'] }); },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to share prescription'),
  });
}

export function useCancelPrescriptionShare() {
  const qc = useQueryClient(); const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ehrService.cancelPrescriptionShare,
    onSuccess: () => { toast('success', 'Pharmacy access revoked'); void qc.invalidateQueries({ queryKey: ['my-prescription-shares'] }); },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to revoke pharmacy access'),
  });
}

export function useMyMedicationReminders() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({ queryKey: ['my-medication-reminders', profile?.id], queryFn: () => ehrService.medicationReminders(profile!.id), enabled: !!profile?.id });
}

export function useCreateMedicationReminder() {
  const profile = useAuthStore((s) => s.profile); const qc = useQueryClient(); const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: { label: string; times: string[]; start_date: string; end_date?: string | null; is_active?: boolean }) => ehrService.createMedicationReminder(profile!.id, input),
    onSuccess: () => { toast('success', 'Medication schedule saved'); void qc.invalidateQueries({ queryKey: ['my-medication-reminders'] }); },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to save medication schedule'),
  });
}

export function useDeleteMedicationReminder() {
  const qc = useQueryClient(); const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ehrService.deleteMedicationReminder,
    onSuccess: () => { toast('success', 'Medication schedule removed'); void qc.invalidateQueries({ queryKey: ['my-medication-reminders'] }); },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to remove medication schedule'),
  });
}

export function usePatientClinicalProfile() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({
    queryKey: ['patient-clinical-profile', profile?.id],
    queryFn: () => ehrService.patientClinicalProfile(profile!.id),
    enabled: !!profile?.id,
  });
}

export function useUpsertPatientClinicalProfile() {
  const profile = useAuthStore((s) => s.profile);
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      allergies: string[];
      chronic_conditions: string[];
      insurance: { provider?: string; policy_no?: string; plan?: string; valid_until?: string };
    }) => ehrService.upsertPatientClinicalProfile(profile!.id, input),
    onSuccess: () => {
      toast('success', 'Clinical safety & insurance profile updated');
      void qc.invalidateQueries({ queryKey: ['patient-clinical-profile'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to save clinical profile'),
  });
}

export function useMyVaccinations() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({
    queryKey: ['my-vaccinations', profile?.id],
    queryFn: () => ehrService.vaccinations(profile!.id),
    enabled: !!profile?.id,
  });
}

export function useAddVaccination() {
  const profile = useAuthStore((s) => s.profile);
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      vaccine_name: string;
      dose_no: number;
      administered_at: string;
      administered_by?: string | null;
      batch_no?: string | null;
      next_due_at?: string | null;
    }) => ehrService.addVaccination({ patientId: profile!.id, ...input }),
    onSuccess: () => {
      toast('success', 'Vaccination record saved');
      void qc.invalidateQueries({ queryKey: ['my-vaccinations'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to save vaccination record'),
  });
}

export function useDeleteVaccination() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ehrService.deleteVaccination,
    onSuccess: () => {
      toast('success', 'Vaccination record removed');
      void qc.invalidateQueries({ queryKey: ['my-vaccinations'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to remove vaccination record'),
  });
}

export function useMyRefillRequests() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({
    queryKey: ['my-refill-requests', profile?.id],
    queryFn: () => ehrService.myRefillRequests(profile!.id),
    enabled: !!profile?.id,
  });
}

export function useRequestPrescriptionRefill() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ prescriptionId, note }: { prescriptionId: string; note?: string }) =>
      ehrService.requestPrescriptionRefill(prescriptionId, note),
    onSuccess: () => {
      toast('success', 'Refill request sent to your doctor');
      void qc.invalidateQueries({ queryKey: ['my-refill-requests'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to request refill'),
  });
}

export function useDoctorRefillRequests(enabled = true) {
  return useQuery({
    queryKey: ['doctor-refill-requests'],
    queryFn: ehrService.doctorRefillRequests,
    enabled,
  });
}

export function useRespondPrescriptionRefill() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ refillId, approve, note }: { refillId: string; approve: boolean; note?: string }) =>
      ehrService.respondPrescriptionRefill(refillId, approve, note),
    onSuccess: (_d, vars) => {
      toast('success', vars.approve ? 'Refill approved and prescription renewed' : 'Refill request declined');
      void qc.invalidateQueries({ queryKey: ['doctor-refill-requests'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to process refill'),
  });
}

export function usePharmacyStockForPrescription(prescriptionId?: string) {
  return useQuery({
    queryKey: ['pharmacy-stock-prescription', prescriptionId],
    queryFn: () => ehrService.pharmacyStockForPrescription(prescriptionId!),
    enabled: !!prescriptionId,
    staleTime: 30_000,
  });
}

export function useUploadPatientDocument() {
  const profile = useAuthStore((s) => s.profile);
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ file, recordType, title, notes }: {
      file: File;
      recordType: 'consultation' | 'diagnosis' | 'surgery' | 'vaccination' | 'allergy' | 'lab' | 'imaging' | 'note';
      title: string;
      notes?: string;
    }) => ehrService.uploadPatientDocument(profile!.id, file, { recordType, title, notes }),
    onSuccess: () => {
      toast('success', 'Document securely uploaded to Medical Records');
      void qc.invalidateQueries({ queryKey: ['my-medical-records'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Document upload failed'),
  });
}

export function useBillingSummary() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({
    queryKey: ['my-billing-summary', profile?.id],
    queryFn: ehrService.billingSummary,
    enabled: !!profile?.id,
  });
}

export function useMyDependents() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({
    queryKey: ['my-dependents', profile?.id],
    queryFn: () => ehrService.dependents(profile!.id),
    enabled: !!profile?.id,
  });
}

export function useAddDependent() {
  const profile = useAuthStore((s) => s.profile);
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      full_name: string;
      relation: PatientDependent['relation'];
      dob?: string | null;
      gender?: Gender | null;
      blood_group?: BloodGroup | null;
      allergies?: string[];
      chronic_conditions?: string[];
    }) => ehrService.addDependent(profile!.id, input),
    onSuccess: () => {
      toast('success', 'Dependent profile saved');
      void qc.invalidateQueries({ queryKey: ['my-dependents'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to save dependent profile'),
  });
}

export function useUpdateDependent() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ id, ...input }: {
      id: string;
      full_name?: string;
      relation?: PatientDependent['relation'];
      dob?: string | null;
      gender?: Gender | null;
      blood_group?: BloodGroup | null;
      allergies?: string[];
      chronic_conditions?: string[];
    }) => ehrService.updateDependent(id, input),
    onSuccess: () => {
      toast('success', 'Dependent profile updated');
      void qc.invalidateQueries({ queryKey: ['my-dependents'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to update dependent profile'),
  });
}

export function useDeleteDependent() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ehrService.deleteDependent,
    onSuccess: () => {
      toast('success', 'Dependent profile removed');
      void qc.invalidateQueries({ queryKey: ['my-dependents'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to remove dependent profile'),
  });
}

export function useUpdateWearableLinks() {
  const profile = useAuthStore((s) => s.profile);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (wearableLinks: Record<string, unknown>) => ehrService.updateWearableLinks(profile!.id, wearableLinks),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['patient-clinical-profile'] });
    },
  });
}

export function useLabTests() {
  return useQuery({
    queryKey: ['lab-tests-catalog'],
    queryFn: ehrService.labTests,
    staleTime: 60_000,
  });
}

export function useVerifiedLaboratories() {
  return useQuery({
    queryKey: ['verified-laboratories'],
    queryFn: ehrService.laboratories,
    staleTime: 60_000,
  });
}

export function useMyLabOrders() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({
    queryKey: ['my-lab-orders', profile?.id],
    queryFn: ehrService.myLabOrders,
    enabled: !!profile?.id,
  });
}

export function useCreateCitizenLabOrder() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      labId: string;
      testIds: string[];
      collectionType?: 'walk_in' | 'home_collection';
      collectionAddress?: string | null;
      collectionWindow?: string | null;
      priority?: Urgency;
    }) => ehrService.createCitizenLabOrder(input),
    onSuccess: () => {
      toast('success', 'Diagnostic order booked');
      void qc.invalidateQueries({ queryKey: ['my-lab-orders'] });
      void qc.invalidateQueries({ queryKey: ['my-billing-summary'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to book diagnostic order'),
  });
}

export function useMyClinicalReferrals() {
  const profile = useAuthStore((s) => s.profile);
  return useQuery({
    queryKey: ['my-clinical-referrals', profile?.id],
    queryFn: () => ehrService.myReferrals(profile!.id),
    enabled: !!profile?.id,
  });
}

export function useRecordCarePayment() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      referenceType: PaymentTransaction['reference_type'];
      referenceId: string;
      paymentMethod: PaymentTransaction['payment_method'];
    }) => ehrService.recordCarePayment(input),
    onSuccess: (tx) => {
      toast('success', `Settlement recorded · Invoice ${tx.invoice_number}`);
      void qc.invalidateQueries({ queryKey: ['my-billing-summary'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to record care payment'),
  });
}

export function useSubmitInsuranceClaim() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      referenceType: InsuranceClaim['reference_type'];
      referenceId: string;
      notes?: string | null;
    }) => ehrService.submitInsuranceClaim(input),
    onSuccess: () => {
      toast('success', 'Insurance claim submitted');
      void qc.invalidateQueries({ queryKey: ['my-billing-summary'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to submit insurance claim'),
  });
}
