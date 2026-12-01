export type BloodBroadcastMode = 'normal' | 'emergency';
export type BloodBroadcastResponseStatus = 'queued' | 'confirmed' | 'declined' | 'withdrawn' | 'released' | 'fulfilled';

export interface BloodDonorStatus {
  id: string;
  profile_id: string;
  blood_group: import('@/types').BloodGroup;
  last_donation_at: string | null;
  donation_count: number;
  is_eligible: boolean;
  is_available: boolean;
  share_name_with_hospitals: boolean;
  share_phone_with_hospitals: boolean;
  last_donation_recorded_by_self?: boolean;
  has_active_deferral?: boolean;
  deferral_type?: 'temporary' | 'permanent' | null;
  deferral_eligible_after?: string | null;
  deferral_reason?: string | null;
}

export interface HospitalEligibleDonor {
  donor_id: string;
  blood_group: import('@/types').BloodGroup;
  donor_city: string | null;
  distance_km: number | null;
  share_name: boolean;
  share_phone: boolean;
  donor_name: string | null;
  donor_phone: string | null;
  last_donation_at: string | null;
  donation_count: number;
}

export interface BloodBroadcast {
  request_id: string;
  hospital_id: string;
  hospital_name: string;
  hospital_city: string | null;
  hospital_address: string | null;
  hospital_lat: number | null;
  hospital_lng: number | null;
  blood_group: import('@/types').BloodGroup;
  units: number;
  urgency: import('@/types').Urgency;
  broadcast_mode: BloodBroadcastMode;
  emergency_reason?: string | null;
  needed_by: string | null;
  broadcast_expires_at: string;
  donor_target_count: number | null;
  response_count: number;
  donor_committed_units?: number;
  total_covered_units?: number;
  remaining_uncovered_units?: number;
  distance_km: number | null;
}

export interface BloodBroadcastResponse {
  response_id: string;
  request_id: string;
  status: BloodBroadcastResponseStatus;
  responded_at: string;
  confirmed_at: string | null;
  hospital_name: string;
  hospital_city: string | null;
  hospital_address: string | null;
  blood_group: import('@/types').BloodGroup;
  units: number;
  urgency: import('@/types').Urgency;
  broadcast_mode: BloodBroadcastMode;
  emergency_reason?: string | null;
  needed_by: string | null;
  broadcast_expires_at: string;
}

export interface HospitalBloodBroadcast {
  request_id: string;
  patient_name: string;
  blood_group: import('@/types').BloodGroup;
  units: number;
  units_fulfilled: number;
  urgency: import('@/types').Urgency;
  broadcast_mode: BloodBroadcastMode;
  emergency_reason?: string | null;
  status: import('@/types').RequestStatus;
  needed_by: string | null;
  broadcast_expires_at: string | null;
  donor_target_count: number | null;
  response_count: number;
  donor_committed_units?: number;
  remaining_uncovered_units?: number;
  broadcast_closed_at: string | null;
  created_at: string;
}

export interface HospitalBloodBroadcastResponse {
  response_id: string;
  donor_id: string;
  donor_name: string;
  donor_phone: string | null;
  donor_blood_group: import('@/types').BloodGroup;
  donor_city: string | null;
  status: BloodBroadcastResponseStatus;
  responded_at: string;
  confirmed_at: string | null;
}
