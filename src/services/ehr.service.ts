import { supabase } from '@/lib/supabase';
import { ApiError, unwrap } from '@/lib/api';
import type {
  BloodGroup,
  ClinicalReferral,
  EmergencyContact,
  Gender,
  InsuranceClaim,
  MedicalRecord,
  MedicationReminder,
  PatientClinicalProfile,
  PatientDependent,
  PaymentTransaction,
  PrescriptionRefillRequest,
  Urgency,
  VaccinationRecord,
} from '@/types';

export interface LabReportSummary {
  id: string;
  report_code: string;
  status: string;
  result_json: Record<string, unknown>;
  created_at: string;
  test_name: string | null;
  file_id: string | null;
  version_no: number;
  is_current: boolean;
  amendment_reason: string | null;
}

export interface EncounterContext {
  appointment_id: string;
  patient_id: string;
  doctor_id: string;
  hospital_id: string | null;
  scheduled_at: string;
  appointment_status: string;
  consultation_type: string;
  reason: string | null;
  patient_name: string;
  digital_health_id: string;
  dob: string | null;
  gender: string | null;
  blood_group: string | null;
  city: string | null;
  phone: string | null;
}

export interface LabReportHistoryItem {
  report_id: string;
  report_code: string;
  version_no: number;
  status: string;
  is_current: boolean;
  result_json: Record<string, unknown>;
  file_id: string | null;
  amendment_reason: string | null;
  created_at: string;
}

export interface LabTestOption {
  id: string;
  code: string;
  name: string;
  category: string | null;
  sample_type: string | null;
  price: number;
  prep_instructions?: string | null;
}

export interface CitizenLabOrderItem {
  item_id: string;
  test_id: string;
  test_name: string;
  price: number;
  prep_instructions: string | null;
  sample_status: string;
  specimen_barcode: string | null;
  sample_rejection_reason: string | null;
}

export interface CitizenLabOrder {
  order_id: string;
  lab_id: string;
  lab_name: string;
  lab_city: string | null;
  priority: Urgency;
  order_status: string;
  collection_type: 'walk_in' | 'home_collection';
  collection_address: string | null;
  collection_window: string | null;
  booked_at: string;
  items: CitizenLabOrderItem[];
}

export interface PatientClinicalProfileWithWearables extends PatientClinicalProfile {
  wearable_links?: Record<string, unknown>;
}

export interface LaboratoryOption {
  id: string;
  name: string;
  city: string | null;
}

export interface RecordConsultationInput {
  appointmentId: string;
  title: string;
  diagnosis: string;
  notes: string;
  prescriptionNotes: string;
  prescriptionItems: {
    medicine_id: string;
    dosage: string;
    frequency: string;
    duration_days: number;
    instructions: string;
  }[];
  vitals: Record<string, string | number>;
  subjectiveNotes: string;
  objectiveNotes: string;
  assessmentNotes: string;
  carePlan: string;
  followUpAt: string | null;
  followUpInstructions: string;
}

export interface PrescriptionItemDetail {
  id: string;
  dosage: string;
  frequency: string;
  duration_days: number;
  instructions?: string | null;
  medicines?: { name?: string | null } | null;
}

export interface PrescriptionWithItems {
  id: string;
  created_at: string;
  notes: string | null;
  prescription_items: PrescriptionItemDetail[];
}

export interface BillingSummary {
  appointments: Array<{
    id: string;
    scheduled_at: string;
    type: string;
    status: string;
    amount: number;
    doctor_name: string;
    specialty: string;
    hospital_name: string | null;
  }>;
  lab_orders: Array<{
    id: string;
    booked_at: string;
    status: string;
    lab_name: string;
    amount: number;
    tests: string[];
  }>;
  pharmacy_shares?: Array<{
    id: string;
    updated_at: string;
    pharmacy_name: string;
    amount: number;
    receipt_code: string | null;
    is_partial: boolean;
  }>;
  admissions?: Array<{
    id: string;
    admitted_at: string;
    discharged_at: string | null;
    hospital_name: string;
    admission_reason: string | null;
    amount: number;
    status: string;
  }>;
  payments?: PaymentTransaction[];
  claims?: InsuranceClaim[];
}

export interface PharmacyStockSummary {
  pharmacy_id: string;
  name: string;
  city: string | null;
  delivery_enabled: boolean;
  matched_items: number;
  total_items: number;
  estimated_total: number;
}

export interface EncounterSafetyProfile {
  allergies: string[];
  chronic_conditions: string[];
  emergency_contacts: EmergencyContact[];
}

export const ehrService = {
  records: (patientId: string): Promise<MedicalRecord[]> =>
    unwrap<MedicalRecord[]>(supabase.from('medical_records')
      .select('*')
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false })
      .limit(100)),

  encounterContext: (appointmentId: string): Promise<EncounterContext | null> =>
    unwrap<EncounterContext[]>(supabase.rpc('get_doctor_encounter_context', {
      p_appointment_id: appointmentId,
    })).then((rows) => rows[0] ?? null),

  prescriptions: async (patientId: string): Promise<PrescriptionWithItems[]> =>
    unwrap<PrescriptionWithItems[]>(
      supabase.from('prescriptions')
        .select('*, prescription_items(*, medicines(name, generic_name))')
        .eq('patient_id', patientId)
        .order('created_at', { ascending: false })
    ),

  async labReports(patientId: string): Promise<LabReportSummary[]> {
    const orders = await unwrap<Array<{ id: string }>>(
      supabase.from('lab_orders').select('id').eq('patient_id', patientId).limit(100),
    );
    if (orders.length === 0) return [];

    const rows = await unwrap<Array<{ id: string; report_code: string; status: string; result_json: Record<string, unknown>; created_at: string; file_id: string | null; version_no: number; is_current: boolean; amendment_reason: string | null; lab_tests?: { name: string } | { name: string }[] }>>(
      supabase.from('lab_reports')
        .select('id, report_code, status, result_json, created_at, file_id, version_no, is_current, amendment_reason, lab_tests(name)')
        .in('order_id', orders.map((order) => order.id))
        .eq('is_current', true)
        .order('created_at', { ascending: false }),
    );
    return rows.map((row) => ({
      id: row.id,
      report_code: row.report_code,
      status: row.status,
      result_json: row.result_json,
      created_at: row.created_at,
      test_name: Array.isArray(row.lab_tests) ? (row.lab_tests[0]?.name ?? null) : (row.lab_tests?.name ?? null),
      file_id: row.file_id,
      version_no: row.version_no,
      is_current: row.is_current,
      amendment_reason: row.amendment_reason,
    }));
  },

  openLabReportDocument: (reportId: string): Promise<string> =>
    supabase.functions.invoke<{ signedUrl: string }>('lab-report-document', { body: { reportId } })
      .then(({ data, error }) => {
        if (error) throw error;
        if (!data?.signedUrl) throw new ApiError('SERVER', 'Could not open laboratory document');
        return data.signedUrl;
      }),

  labReportHistory: (reportId: string): Promise<LabReportHistoryItem[]> =>
    unwrap<LabReportHistoryItem[]>(supabase.rpc('get_lab_report_history', { p_report_id: reportId })),

  labReportAccessHistory: (reportId: string) =>
    unwrap<Array<{ accessed_at: string; accessor_name: string; accessor_role: string; access_type: string }>>(
      supabase.rpc('get_lab_report_access_history', { p_report_id: reportId }),
    ),

  labTests: (): Promise<LabTestOption[]> =>
    unwrap<LabTestOption[]>(supabase.from('lab_tests')
      .select('id, code, name, category, sample_type, price, prep_instructions')
      .order('category')
      .order('name')
      .limit(500)),

  laboratories: (): Promise<LaboratoryOption[]> =>
    unwrap<LaboratoryOption[]>(supabase.from('laboratories')
      .select('id, name, city')
      .eq('verification', 'verified')
      .order('name')
      .limit(100)),

  searchMedicines: (query: string) =>
    unwrap<{ id: string; name: string }[]>(
      supabase.from('medicines')
        .select('id, name')
        .ilike('name', `%${query}%`)
        .limit(20)
    ),

  pharmacies: () =>
    unwrap<Array<{ id: string; name: string; city: string | null }>>(
      supabase.from('pharmacies').select('id, name, city').eq('verification', 'verified').order('name').limit(100)
    ),

  prescriptionShares: (patientId: string) =>
    unwrap<Array<{
      id: string;
      prescription_id: string;
      pharmacy_id: string;
      status: string;
      delivery_requested?: boolean;
      fulfillment_notes?: string | null;
      created_at: string;
      updated_at: string;
      pharmacy: { id: string; name: string; city: string | null; delivery_enabled?: boolean } | Array<{ id: string; name: string; city: string | null; delivery_enabled?: boolean }> | null;
    }>>(
      supabase.from('prescription_pharmacy_shares')
        .select('id, prescription_id, pharmacy_id, status, delivery_requested, fulfillment_notes, created_at, updated_at, pharmacy:pharmacy_id(id, name, city, delivery_enabled)')
        .eq('patient_id', patientId).order('created_at', { ascending: false }).limit(100)
    ).then((rows) => rows.map((row) => ({ ...row, pharmacy: Array.isArray(row.pharmacy) ? row.pharmacy[0] : row.pharmacy }))),

  cancelPrescriptionShare: (shareId: string) =>
    unwrap(supabase.rpc('cancel_prescription_pharmacy_share', { p_share_id: shareId })),

  medicationReminders: (patientId: string): Promise<MedicationReminder[]> =>
    unwrap<MedicationReminder[]>(supabase.from('medication_reminders').select('*').eq('patient_id', patientId).order('start_date', { ascending: false })),

  createMedicationReminder: (patientId: string, input: { label: string; times: string[]; start_date: string; end_date?: string | null; is_active?: boolean }) =>
    unwrap<MedicationReminder>(supabase.from('medication_reminders').insert({
      patient_id: patientId, label: input.label, times: input.times,
      start_date: input.start_date, end_date: input.end_date ?? null, is_active: input.is_active ?? true,
    }).select().single()),

  deleteMedicationReminder: (id: string) => unwrap(supabase.from('medication_reminders').delete().eq('id', id)),

  recordConsultation: async (input: RecordConsultationInput): Promise<string> =>
    unwrap<string>(supabase.rpc('record_consultation', {
      p_appointment_id: input.appointmentId,
      p_title: input.title,
      p_diagnosis: input.diagnosis,
      p_notes: input.notes,
      p_prescription_notes: input.prescriptionNotes || null,
      p_prescription_items: input.prescriptionItems.length > 0 ? input.prescriptionItems : null,
      p_vitals: Object.keys(input.vitals).length > 0 ? input.vitals : null,
      p_subjective_notes: input.subjectiveNotes || null,
      p_objective_notes: input.objectiveNotes || null,
      p_assessment_notes: input.assessmentNotes || null,
      p_care_plan: input.carePlan || null,
      p_follow_up_at: input.followUpAt,
      p_follow_up_instructions: input.followUpInstructions || null,
    })),

  createLabOrder: (input: { appointmentId: string; labId: string; priority: string; testIds: string[] }) =>
    unwrap(supabase.rpc('create_lab_order_for_encounter', {
      p_appointment_id: input.appointmentId,
      p_lab_id: input.labId,
      p_priority: input.priority,
      p_test_ids: input.testIds,
    })),

  patientClinicalProfile: async (patientId: string): Promise<PatientClinicalProfileWithWearables | null> => {
    const { data, error } = await supabase
      .from('patient_profiles')
      .select('profile_id, allergies, chronic_conditions, insurance, wearable_links')
      .eq('profile_id', patientId)
      .maybeSingle();
    if (error) throw error;
    return data as PatientClinicalProfileWithWearables | null;
  },

  upsertPatientClinicalProfile: (
    patientId: string,
    input: {
      allergies: string[];
      chronic_conditions: string[];
      insurance: PatientClinicalProfile['insurance'];
      wearable_links?: Record<string, unknown>;
    },
  ): Promise<PatientClinicalProfileWithWearables> => {
    const payload: Record<string, unknown> = {
      profile_id: patientId,
      allergies: input.allergies,
      chronic_conditions: input.chronic_conditions,
      insurance: input.insurance,
      updated_at: new Date().toISOString(),
    };
    if (input.wearable_links !== undefined) {
      payload.wearable_links = input.wearable_links;
    }
    return unwrap<PatientClinicalProfileWithWearables>(
      supabase.from('patient_profiles')
        .upsert(payload, { onConflict: 'profile_id' })
        .select('profile_id, allergies, chronic_conditions, insurance, wearable_links')
        .single(),
    );
  },

  updateWearableLinks: (
    patientId: string,
    wearableLinks: Record<string, unknown>,
  ): Promise<PatientClinicalProfileWithWearables> =>
    unwrap<PatientClinicalProfileWithWearables>(
      supabase.from('patient_profiles')
        .upsert({
          profile_id: patientId,
          wearable_links: wearableLinks,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'profile_id' })
        .select('profile_id, allergies, chronic_conditions, insurance, wearable_links')
        .single(),
    ),

  encounterSafetyProfile: (appointmentId: string): Promise<EncounterSafetyProfile | null> =>
    unwrap<EncounterSafetyProfile[]>(
      supabase.rpc('get_doctor_encounter_safety_profile', { p_appointment_id: appointmentId }),
    ).then((rows) => rows[0] ?? null),

  vaccinations: (patientId: string): Promise<VaccinationRecord[]> =>
    unwrap<VaccinationRecord[]>(
      supabase.from('vaccinations')
        .select('*')
        .eq('patient_id', patientId)
        .order('administered_at', { ascending: false })
        .limit(100),
    ),

  addVaccination: (input: {
    patientId: string;
    vaccine_name: string;
    dose_no: number;
    administered_at: string;
    administered_by?: string | null;
    batch_no?: string | null;
    next_due_at?: string | null;
  }): Promise<VaccinationRecord> =>
    unwrap<VaccinationRecord>(
      supabase.from('vaccinations').insert({
        patient_id: input.patientId,
        vaccine_name: input.vaccine_name.trim(),
        dose_no: input.dose_no,
        administered_at: input.administered_at,
        administered_by: input.administered_by?.trim() || null,
        batch_no: input.batch_no?.trim() || null,
        next_due_at: input.next_due_at || null,
      }).select().single(),
    ),

  deleteVaccination: (id: string) =>
    unwrap(supabase.from('vaccinations').delete().eq('id', id)),

  sharePrescription: (prescriptionId: string, pharmacyId: string, deliveryRequested = false) =>
    unwrap(supabase.rpc('share_prescription_with_pharmacy', {
      p_prescription_id: prescriptionId,
      p_pharmacy_id: pharmacyId,
      p_delivery_requested: deliveryRequested,
    })),

  pharmacyStockForPrescription: (prescriptionId: string): Promise<PharmacyStockSummary[]> =>
    unwrap<PharmacyStockSummary[]>(
      supabase.rpc('get_pharmacy_stock_availability', { p_prescription_id: prescriptionId }),
    ),

  requestPrescriptionRefill: (prescriptionId: string, note?: string): Promise<PrescriptionRefillRequest> =>
    unwrap<PrescriptionRefillRequest>(
      supabase.rpc('request_prescription_refill', {
        p_prescription_id: prescriptionId,
        p_note: note?.trim() || null,
      }),
    ),

  myRefillRequests: (patientId: string): Promise<PrescriptionRefillRequest[]> =>
    unwrap<PrescriptionRefillRequest[]>(
      supabase.from('prescription_refill_requests')
        .select('*')
        .eq('patient_id', patientId)
        .order('created_at', { ascending: false })
        .limit(50),
    ),

  doctorRefillRequests: (): Promise<PrescriptionRefillRequest[]> =>
    unwrap<PrescriptionRefillRequest[]>(supabase.rpc('get_doctor_refill_requests')),

  respondPrescriptionRefill: (refillId: string, approve: boolean, note?: string): Promise<PrescriptionRefillRequest> =>
    unwrap<PrescriptionRefillRequest>(
      supabase.rpc('respond_prescription_refill', {
        p_refill_id: refillId,
        p_approve: approve,
        p_note: note?.trim() || null,
      }),
    ),

  uploadPatientDocument: async (
    patientId: string,
    file: File,
    meta: { recordType: MedicalRecord['type']; title: string; notes?: string },
  ): Promise<string> => {
    const allowedMime = new Set(['application/pdf', 'image/jpeg', 'image/png']);
    if (!allowedMime.has(file.type)) {
      throw new ApiError('VALIDATION', 'Only PDF, JPG, or PNG documents are allowed');
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new ApiError('VALIDATION', 'Document size must not exceed 10 MB');
    }
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-64);
    const path = `${patientId}/${Date.now()}-${safeName}`;
    const up = await supabase.storage.from('documents').upload(path, file, { contentType: file.type, upsert: false });
    if (up.error) throw up.error;

    const fileRow = await unwrap<{ id: string }>(
      supabase.from('files').insert({
        owner_id: patientId,
        bucket: 'documents',
        path,
        mime: file.type,
        size_bytes: file.size,
        purpose: 'patient_record',
      }).select('id').single(),
    );

    return unwrap<string>(
      supabase.rpc('attach_patient_document_record', {
        p_file_id: fileRow.id,
        p_record_type: meta.recordType,
        p_title: meta.title,
        p_notes: meta.notes?.trim() || null,
      }),
    );
  },

  openPatientDocument: async (fileId: string): Promise<string> => {
    const rows = await unwrap<Array<{ bucket: string; path: string }>>(
      supabase.rpc('get_patient_document_file', { p_file_id: fileId }),
    );
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND', 'Document not found');
    const signed = await supabase.storage.from(row.bucket).createSignedUrl(row.path, 300);
    if (signed.error || !signed.data?.signedUrl) {
      throw signed.error ?? new ApiError('SERVER', 'Unable to create signed document link');
    }
    return signed.data.signedUrl;
  },

  billingSummary: (): Promise<BillingSummary> =>
    unwrap<BillingSummary>(supabase.rpc('get_my_billing_summary')),

  dependents: (guardianId: string): Promise<PatientDependent[]> =>
    unwrap<PatientDependent[]>(
      supabase.from('patient_dependents')
        .select('*')
        .eq('guardian_id', guardianId)
        .order('created_at', { ascending: false })
        .limit(50),
    ),

  addDependent: (
    guardianId: string,
    input: {
      full_name: string;
      relation: PatientDependent['relation'];
      dob?: string | null;
      gender?: Gender | null;
      blood_group?: BloodGroup | null;
      allergies?: string[];
      chronic_conditions?: string[];
    },
  ): Promise<PatientDependent> =>
    unwrap<PatientDependent>(
      supabase.from('patient_dependents')
        .insert({
          guardian_id: guardianId,
          full_name: input.full_name.trim(),
          relation: input.relation,
          dob: input.dob || null,
          gender: input.gender || null,
          blood_group: input.blood_group || null,
          allergies: input.allergies ?? [],
          chronic_conditions: input.chronic_conditions ?? [],
        })
        .select()
        .single(),
    ),

  updateDependent: (
    id: string,
    input: {
      full_name?: string;
      relation?: PatientDependent['relation'];
      dob?: string | null;
      gender?: Gender | null;
      blood_group?: BloodGroup | null;
      allergies?: string[];
      chronic_conditions?: string[];
    },
  ): Promise<PatientDependent> =>
    unwrap<PatientDependent>(
      supabase.from('patient_dependents')
        .update({
          ...(input.full_name !== undefined ? { full_name: input.full_name.trim() } : {}),
          ...(input.relation !== undefined ? { relation: input.relation } : {}),
          ...(input.dob !== undefined ? { dob: input.dob || null } : {}),
          ...(input.gender !== undefined ? { gender: input.gender || null } : {}),
          ...(input.blood_group !== undefined ? { blood_group: input.blood_group || null } : {}),
          ...(input.allergies !== undefined ? { allergies: input.allergies } : {}),
          ...(input.chronic_conditions !== undefined ? { chronic_conditions: input.chronic_conditions } : {}),
        })
        .eq('id', id)
        .select()
        .single(),
    ),

  deleteDependent: (id: string) =>
    unwrap(supabase.from('patient_dependents').delete().eq('id', id)),

  createCitizenLabOrder: (input: {
    labId: string;
    testIds: string[];
    collectionType?: 'walk_in' | 'home_collection';
    collectionAddress?: string | null;
    collectionWindow?: string | null;
    priority?: Urgency;
  }) =>
    unwrap(
      supabase.rpc('create_citizen_lab_order', {
        p_lab_id: input.labId,
        p_test_ids: input.testIds,
        p_collection_type: input.collectionType ?? 'walk_in',
        p_collection_address: input.collectionAddress?.trim() || null,
        p_collection_window: input.collectionWindow?.trim() || null,
        p_priority: input.priority ?? 'standard',
      }),
    ),

  myLabOrders: (): Promise<CitizenLabOrder[]> =>
    unwrap<CitizenLabOrder[]>(supabase.rpc('get_my_lab_orders')),

  myReferrals: (patientId: string): Promise<ClinicalReferral[]> =>
    unwrap<ClinicalReferral[]>(
      supabase.from('clinical_referrals')
        .select('*')
        .eq('patient_id', patientId)
        .order('created_at', { ascending: false })
        .limit(50),
    ),

  recordCarePayment: (input: {
    referenceType: PaymentTransaction['reference_type'];
    referenceId: string;
    paymentMethod: PaymentTransaction['payment_method'];
  }): Promise<PaymentTransaction> =>
    unwrap<PaymentTransaction>(
      supabase.rpc('record_care_payment', {
        p_reference_type: input.referenceType,
        p_reference_id: input.referenceId,
        p_payment_method: input.paymentMethod,
      }),
    ),

  submitInsuranceClaim: (input: {
    referenceType: InsuranceClaim['reference_type'];
    referenceId: string;
    notes?: string | null;
  }): Promise<InsuranceClaim> =>
    unwrap<InsuranceClaim>(
      supabase.rpc('submit_insurance_claim', {
        p_reference_type: input.referenceType,
        p_reference_id: input.referenceId,
        p_notes: input.notes?.trim() || null,
      }),
    ),

  exportPersonalHealthData: (): Promise<Record<string, unknown>> =>
    unwrap<Record<string, unknown>>(supabase.rpc('export_my_personal_health_data')),

  requestAccountErasure: (reason?: string): Promise<string> =>
    unwrap<string>(
      supabase.rpc('request_account_erasure', {
        p_reason: reason?.trim() || null,
      }),
    ),
};
