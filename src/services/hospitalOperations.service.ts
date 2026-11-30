import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import type { HospitalDoctorRequest } from '@/types';

export interface HospitalClinician {
  doctor_id: string;
  profile_id: string;
  full_name: string;
  specialty: string | null;
  verification: string;
  clinic_enabled: boolean;
  video_enabled: boolean;
}

export interface HospitalDoctorRequestRow extends HospitalDoctorRequest {
  doctor?: {
    id: string;
    specialty: string;
    license_no: string;
    experience_years: number;
    verification: string;
  } | null;
}

export interface ProcedureScheduleRow {
  id: string;
  hospital_id: string;
  patient_id: string;
  doctor_id: string | null;
  ot_room: string;
  procedure_name: string;
  scheduled_at: string;
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
  notes: string | null;
  created_at: string;
}

export interface HospitalAllLabOrderRow {
  order_id: string;
  appointment_id: string | null;
  admission_id: string | null;
  patient_id: string;
  patient_name: string;
  doctor_id: string | null;
  doctor_name: string | null;
  lab_id: string;
  lab_name: string;
  priority: string;
  order_status: string;
  booked_at: string;
  test_id: string;
  test_code: string;
  test_name: string;
  sample_status: string;
  specimen_barcode: string | null;
  collected_at: string | null;
  report_id: string | null;
  report_status: string | null;
  report_code: string | null;
}

export interface DischargeSummaryPayload {
  primary_diagnosis?: string;
  hospital_course?: string;
  follow_up_instructions?: string;
}

export interface ScheduleProcedureInput {
  hospitalId: string;
  patientDhi: string;
  doctorId?: string | null;
  otRoom: string;
  procedureName: string;
  scheduledAt: string;
  notes?: string;
}

export const hospitalOperationsService = {
  clinicians: (hospitalId: string) =>
    unwrap<HospitalClinician[]>(supabase.rpc('get_hospital_clinicians', { p_hospital_id: hospitalId })),

  rejectBedRequest: (requestId: string, notes?: string) =>
    unwrap<Record<string, unknown>>(supabase.rpc('reject_bed_request', {
      p_request_id: requestId,
      p_review_notes: notes?.trim() || null,
    })),

  assignAdmissionDoctor: (admissionId: string, doctorId: string | null) =>
    unwrap<Record<string, unknown>>(supabase.rpc('assign_admission_doctor', {
      p_admission_id: admissionId,
      p_doctor_id: doctorId,
    })),

  transferAdmission: (admissionId: string, targetBedId: string, reason: string, notes?: string) =>
    unwrap<Record<string, unknown>>(supabase.rpc('transfer_admission', {
      p_admission_id: admissionId,
      p_target_bed_id: targetBedId,
      p_reason: reason.trim(),
      p_notes: notes?.trim() || null,
    })),

  dischargeAdmission: (
    admissionId: string,
    notes?: string,
    summary?: DischargeSummaryPayload,
    stayFeeBdt?: number,
  ) => {
    const cleanedSummary = summary
      ? {
          ...(summary.primary_diagnosis?.trim() ? { primary_diagnosis: summary.primary_diagnosis.trim() } : {}),
          ...(summary.hospital_course?.trim() ? { hospital_course: summary.hospital_course.trim() } : {}),
          ...(summary.follow_up_instructions?.trim() ? { follow_up_instructions: summary.follow_up_instructions.trim() } : {}),
        }
      : undefined;

    return unwrap<Record<string, unknown>>(supabase.rpc('discharge_admission', {
      p_admission_id: admissionId,
      p_discharge_notes: notes?.trim() || null,
      ...(cleanedSummary && Object.keys(cleanedSummary).length > 0 ? { p_discharge_summary: cleanedSummary } : {}),
      ...(typeof stayFeeBdt === 'number' && !Number.isNaN(stayFeeBdt) ? { p_stay_fee_bdt: Math.max(0, stayFeeBdt) } : {}),
    }));
  },

  affiliationRequests: (hospitalId: string) =>
    unwrap<HospitalDoctorRequestRow[]>(
      supabase
        .from('hospital_doctor_requests')
        .select('*, doctor:doctor_id(id, specialty, license_no, experience_years, verification)')
        .eq('hospital_id', hospitalId)
        .order('created_at', { ascending: false }),
    ),

  reviewAffiliation: (requestId: string, approve: boolean, notes?: string) =>
    unwrap<HospitalDoctorRequest>(
      supabase.rpc('review_hospital_affiliation', {
        p_request_id: requestId,
        p_approve: approve,
        p_notes: notes?.trim() || null,
      }),
    ),

  procedureSchedules: (hospitalId: string) =>
    unwrap<ProcedureScheduleRow[]>(
      supabase
        .from('procedure_schedules')
        .select('*')
        .eq('hospital_id', hospitalId)
        .order('scheduled_at', { ascending: true }),
    ),

  scheduleProcedure: (input: ScheduleProcedureInput) =>
    unwrap<ProcedureScheduleRow>(
      supabase.rpc('schedule_hospital_procedure', {
        p_hospital_id: input.hospitalId,
        p_patient_dhi: input.patientDhi.trim(),
        p_doctor_id: input.doctorId || null,
        p_ot_room: input.otRoom.trim(),
        p_procedure_name: input.procedureName.trim(),
        p_scheduled_at: input.scheduledAt,
        p_notes: input.notes?.trim() || null,
      }),
    ),

  allLabOrders: (hospitalId: string) =>
    unwrap<HospitalAllLabOrderRow[]>(
      supabase.rpc('get_hospital_all_lab_orders', { p_hospital_id: hospitalId }),
    ),
};
