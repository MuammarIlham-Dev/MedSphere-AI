import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';

export type BedCategory = 'general' | 'cabin' | 'icu' | 'hdu' | 'emergency' | 'maternity' | 'pediatric' | 'isolation' | 'other';
export type BedStatus = 'available' | 'reserved' | 'occupied' | 'cleaning' | 'maintenance' | 'blocked';

export interface BedAvailabilityRow {
  hospital_id: string;
  hospital_name: string;
  city: string | null;
  category: BedCategory | string;
  available_count: number;
  total_count?: number;
}

export interface RequestBedInput {
  hospital_id: string;
  category: string;
  requested_from: string;
  requested_until?: string | null;
  is_emergency?: boolean;
  reason: string;
  contact_name: string;
  contact_phone: string;
}

export interface CreateBedInput {
  hospital_id: string;
  ward_name: string;
  bed_number: string;
  category: string;
  citizen_visible: boolean;
  citizen_requestable: boolean;
  emergency_only: boolean;
}

export interface HospitalBedRow {
  id: string;
  hospital_id: string;
  ward_name: string;
  bed_number: string;
  category: string;
  status: BedStatus | string;
  citizen_visible: boolean;
  citizen_requestable: boolean;
  emergency_only: boolean;
}

export interface BedRequestRow {
  id: string;
  hospital_id: string;
  patient_id: string;
  patient_name_snapshot: string;
  category: string;
  status: string;
  reason: string;
  is_emergency: boolean;
  requested_from: string;
  requested_until?: string | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  hospital?: { name: string; city: string | null } | null;
}

export interface BedReservationRow {
  id: string;
  hospital_id: string;
  bed_id: string;
  request_id: string;
  status: string;
  reserved_at: string;
}

export interface HospitalAdmissionRow {
  id: string;
  hospital_id: string;
  patient_id: string;
  patient_name_snapshot: string;
  doctor_id: string | null;
  bed_id: string | null;
  admission_reason: string;
  status: string;
  admitted_at: string;
}

export const bedService = {
  availability: (city?: string) =>
    unwrap<BedAvailabilityRow[]>(
      supabase.rpc('get_public_bed_availability', {
        p_city: city?.trim() || null,
      }),
    ),
  request: (x: RequestBedInput) =>
    unwrap<BedRequestRow>(
      supabase.rpc('request_bed', {
        p_hospital_id: x.hospital_id,
        p_category: x.category,
        p_requested_from: x.requested_from,
        p_requested_until: x.requested_until ?? null,
        p_is_emergency: x.is_emergency ?? false,
        p_reason: x.reason,
        p_contact_name: x.contact_name,
        p_contact_phone: x.contact_phone,
      }),
    ),
  cancel: (id: string) =>
    unwrap<BedRequestRow>(supabase.rpc('cancel_bed_request', { p_request_id: id })),
  my: (id: string) =>
    unwrap<BedRequestRow[]>(
      supabase
        .from('bed_requests')
        .select('*, hospital:hospital_id(name,city)')
        .eq('patient_id', id)
        .order('created_at', { ascending: false }),
    ),
  beds: (id: string) =>
    unwrap<HospitalBedRow[]>(
      supabase
        .from('hospital_beds')
        .select('*')
        .eq('hospital_id', id)
        .order('ward_name')
        .order('bed_number'),
    ),
  requests: (id: string) =>
    unwrap<BedRequestRow[]>(
      supabase
        .from('bed_requests')
        .select('*')
        .eq('hospital_id', id)
        .order('created_at', { ascending: false }),
    ),
  reservations: (id: string) =>
    unwrap<BedReservationRow[]>(
      supabase
        .from('bed_reservations')
        .select('*')
        .eq('hospital_id', id)
        .order('reserved_at', { ascending: false }),
    ),
  admissions: (id: string) =>
    unwrap<HospitalAdmissionRow[]>(
      supabase
        .from('admissions')
        .select('*')
        .eq('hospital_id', id)
        .order('admitted_at', { ascending: false }),
    ),
  add: (x: CreateBedInput) =>
    unwrap<HospitalBedRow>(
      supabase.rpc('create_hospital_bed', {
        p_hospital_id: x.hospital_id,
        p_ward_name: x.ward_name,
        p_bed_number: x.bed_number,
        p_category: x.category,
        p_citizen_visible: x.citizen_visible,
        p_citizen_requestable: x.citizen_requestable,
        p_emergency_only: x.emergency_only,
      }),
    ),
  approve: (id: string, bedId?: string) =>
    unwrap<BedReservationRow>(
      supabase.rpc('approve_bed_request', {
        p_request_id: id,
        p_bed_id: bedId ?? null,
      }),
    ),
  admit: (id: string) =>
    unwrap<HospitalAdmissionRow>(
      supabase.rpc('admit_bed_reservation', { p_reservation_id: id }),
    ),
  discharge: (id: string) =>
    unwrap<HospitalAdmissionRow>(supabase.rpc('discharge_admission', { p_admission_id: id })),
  setStatus: (bedId: string, status: 'available' | 'cleaning' | 'maintenance' | 'blocked', notes?: string) =>
    unwrap<HospitalBedRow>(
      supabase.rpc('set_hospital_bed_status', {
        p_bed_id: bedId,
        p_status: status,
        ...(notes?.trim() ? { p_notes: notes.trim() } : {}),
      }),
    ),
};
