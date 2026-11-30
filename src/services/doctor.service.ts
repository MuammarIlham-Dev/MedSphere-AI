import { supabase } from '@/lib/supabase';
import { ApiError, unwrap } from '@/lib/api';
export interface TimeSlot { start: string; end: string; type: 'video' | 'clinic'; available: boolean; }

import { generateSlots } from '@/lib/utils';

import type {
  Doctor,
  DoctorCard,
  DoctorCredential,
  DoctorSearchFilters,
  DoctorSchedule,
  HospitalDoctorRequest,
  InpatientCareEntry,
  Urgency,
} from '@/types';

export interface DoctorAffiliationRequestRow extends HospitalDoctorRequest {
  hospital?: { name: string; city: string | null } | null;
}

export interface DoctorInpatientAdmissionRow {
  admission_id: string;
  hospital_id: string;
  hospital_name: string;
  patient_id: string;
  patient_name: string;
  bed_number: string | null;
  ward_name: string | null;
  bed_category: string | null;
  admission_reason: string;
  status: string;
  admitted_at: string;
}

export interface AddInpatientCareEntryInput {
  admissionId: string;
  entryType: InpatientCareEntry['entry_type'];
  vitals?: Record<string, string | number>;
  medicationName?: string;
  dose?: string;
  marStatus?: InpatientCareEntry['mar_status'];
  notes?: string;
}

export interface DoctorDischargeInput {
  admissionId: string;
  notes?: string;
  summary?: {
    primary_diagnosis?: string;
    hospital_course?: string;
    follow_up_instructions?: string;
  };
  stayFeeBdt?: number;
}

export const doctorService = {
  async getMyDoctor(profileId: string): Promise<Doctor | null> {
    return unwrap<Doctor | null>(
      supabase.from('doctors').select('*').eq('profile_id', profileId).maybeSingle()
    );
  },

  async apply(profileId: string, data: { specialty: string; license_no: string; experience_years: number; qualifications: string[]; consultation_fee: number }) {
    return unwrap(
      supabase.from('doctors').insert({
        profile_id: profileId,
        specialty: data.specialty,
        license_no: data.license_no,
        experience_years: data.experience_years,
        qualifications: data.qualifications,
        consultation_fee: data.consultation_fee,
        verification: 'pending',
      })
    );
  },

  credentials: (): Promise<DoctorCredential[]> =>
    unwrap<DoctorCredential[]>(supabase.from('doctor_credentials')
      .select('*, file:file_id(bucket,path,mime,size_bytes)')
      .order('created_at', { ascending: false })
      .limit(50)),

  async uploadCredential(input: {
    credentialType: DoctorCredential['credential_type'];
    file: File;
    documentNumber?: string;
    issuedAt?: string;
    expiresAt?: string;
  }): Promise<DoctorCredential> {
    const user = (await supabase.auth.getUser()).data.user;
    if (!user) throw new ApiError('AUTH', 'Not signed in');
    const allowed = new Set(['application/pdf', 'image/jpeg', 'image/png']);
    if (!allowed.has(input.file.type)) throw new ApiError('VALIDATION', 'Credential must be a PDF, JPG, or PNG');
    if (input.file.size > 10 * 1024 * 1024) throw new ApiError('VALIDATION', 'Credential file must be 10 MB or smaller');

    const ext = input.file.type === 'application/pdf' ? 'pdf' : input.file.type === 'image/png' ? 'png' : 'jpg';
    const path = user.id + '/credentials/' + crypto.randomUUID() + '.' + ext;
    const upload = await supabase.storage.from('documents').upload(path, input.file, {
      contentType: input.file.type,
      upsert: false,
    });
    if (upload.error) throw upload.error;

    const digest = await crypto.subtle.digest('SHA-256', await input.file.arrayBuffer());
    const sha256 = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');

    let fileId: string | null = null;
    try {
      const fileRow = await unwrap<{ id: string }>(supabase.from('files').insert({
        owner_id: user.id,
        bucket: 'documents',
        path,
        mime: input.file.type,
        size_bytes: input.file.size,
        sha256,
        purpose: 'doctor_credential',
      }).select('id').single());

      fileId = fileRow.id;
      return await unwrap<DoctorCredential>(supabase.rpc('submit_doctor_credential', {
        p_credential_type: input.credentialType,
        p_file_id: fileRow.id,
        p_document_number: input.documentNumber || null,
        p_issued_at: input.issuedAt || null,
        p_expires_at: input.expiresAt || null,
      }));
    } catch (error) {
      await supabase.storage.from('documents').remove([path]);
      if (fileId) await supabase.from('files').delete().eq('id', fileId);
      throw error;
    }
  },

  async search(filters: DoctorSearchFilters): Promise<DoctorCard[]> {
    let q = supabase
      .from('doctors')
      .select(`*, profiles!inner(full_name, avatar_url, gender), hospitals(name, city)`)
      .eq('verification', 'verified')
      .order('rating_avg', { ascending: false })
      .limit(50);
    if (filters.specialty) q = q.eq('specialty', filters.specialty);
    if (filters.language) q = q.contains('languages', [filters.language]);
    if (filters.query) q = q.ilike('profiles.full_name', `%${filters.query}%`);
    if (filters.gender) q = q.eq('profiles.gender', filters.gender);
    if (filters.city) q = q.eq('hospitals.city', filters.city);
    if (filters.type === 'video') q = q.eq('video_enabled', true);
    if (filters.type === 'clinic') q = q.eq('clinic_enabled', true);
    interface SearchRow {
      id: string;
      specialty: string;
      experience_years: number;
      consultation_fee: number;
      rating_avg: number;
      rating_count: number;
      video_enabled: boolean;
      clinic_enabled: boolean;
      languages: string[];
      profiles: { full_name: string; avatar_url: string; gender: string };
      hospitals: { name: string; city: string } | null;
    }
    const rows = await unwrap<SearchRow[]>(q);
    return rows.map((r) => ({
      ...r,
      full_name: r.profiles.full_name,
      avatar_url: r.profiles.avatar_url,
      gender: r.profiles.gender,
      hospital_name: r.hospitals?.name ?? null,
      hospital_city: r.hospitals?.city ?? null,
      profiles: undefined,
      hospitals: undefined,
    })) as unknown as DoctorCard[];
  },

  async slots(doctorId: string, dateISO: string, timezoneOffset: string = '+06:00'): Promise<TimeSlot[]> {
    const schedules = await unwrap<DoctorSchedule[]>(
      supabase.from('doctor_schedules').select('*').eq('doctor_id', doctorId).eq('is_active', true),
    );
    const dayStartISO = `${dateISO}T00:00:00${timezoneOffset}`;
    const dayEndISO = `${dateISO}T23:59:59${timezoneOffset}`;
    const booked = await unwrap<Array<{ scheduled_at: string }>>(
      supabase.from('appointments').select('scheduled_at').eq('doctor_id', doctorId)
        .gte('scheduled_at', dayStartISO).lte('scheduled_at', dayEndISO)
        .not('status', 'in', '("cancelled","no_show")'),
    );
    return generateSlots(schedules, booked.map((b) => b.scheduled_at), dateISO, timezoneOffset);
  },

  myAffiliationRequests: (doctorId: string): Promise<DoctorAffiliationRequestRow[]> =>
    unwrap<DoctorAffiliationRequestRow[]>(
      supabase
        .from('hospital_doctor_requests')
        .select('*, hospital:hospital_id(name, city)')
        .eq('doctor_id', doctorId)
        .order('created_at', { ascending: false }),
    ),

  requestHospitalAffiliation: (hospitalId: string, notes?: string): Promise<HospitalDoctorRequest> =>
    unwrap<HospitalDoctorRequest>(
      supabase.rpc('request_hospital_affiliation', {
        p_hospital_id: hospitalId,
        p_notes: notes?.trim() || null,
      }),
    ),

  inpatientAdmissions: (): Promise<DoctorInpatientAdmissionRow[]> =>
    unwrap<DoctorInpatientAdmissionRow[]>(supabase.rpc('get_doctor_inpatient_admissions')),

  inpatientCareEntries: (admissionId: string): Promise<InpatientCareEntry[]> =>
    unwrap<InpatientCareEntry[]>(
      supabase
        .from('inpatient_care_entries')
        .select('*')
        .eq('admission_id', admissionId)
        .order('created_at', { ascending: false })
        .limit(100),
    ),

  addInpatientCareEntry: (input: AddInpatientCareEntryInput): Promise<InpatientCareEntry> =>
    unwrap<InpatientCareEntry>(
      supabase.rpc('add_inpatient_care_entry', {
        p_admission_id: input.admissionId,
        p_entry_type: input.entryType,
        p_vitals: input.vitals && Object.keys(input.vitals).length > 0 ? input.vitals : {},
        p_medication_name: input.medicationName?.trim() || null,
        p_dose: input.dose?.trim() || null,
        p_mar_status: input.marStatus || null,
        p_notes: input.notes?.trim() || null,
      }),
    ),

  createInpatientLabOrder: (input: {
    admissionId: string;
    labId: string;
    priority: Urgency;
    testIds: string[];
  }) =>
    unwrap<Record<string, unknown>>(
      supabase.rpc('create_lab_order_for_inpatient', {
        p_admission_id: input.admissionId,
        p_lab_id: input.labId,
        p_priority: input.priority,
        p_test_ids: input.testIds,
      }),
    ),

  dischargeInpatient: (input: DoctorDischargeInput) => {
    const cleanedSummary = input.summary
      ? {
          ...(input.summary.primary_diagnosis?.trim() ? { primary_diagnosis: input.summary.primary_diagnosis.trim() } : {}),
          ...(input.summary.hospital_course?.trim() ? { hospital_course: input.summary.hospital_course.trim() } : {}),
          ...(input.summary.follow_up_instructions?.trim() ? { follow_up_instructions: input.summary.follow_up_instructions.trim() } : {}),
        }
      : undefined;
    return unwrap<Record<string, unknown>>(
      supabase.rpc('discharge_admission', {
        p_admission_id: input.admissionId,
        p_discharge_notes: input.notes?.trim() || null,
        ...(cleanedSummary && Object.keys(cleanedSummary).length > 0 ? { p_discharge_summary: cleanedSummary } : {}),
        ...(typeof input.stayFeeBdt === 'number' && !Number.isNaN(input.stayFeeBdt) ? { p_stay_fee_bdt: Math.max(0, input.stayFeeBdt) } : {}),
      }),
    );
  },
};
