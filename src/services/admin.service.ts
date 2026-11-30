import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import type { AmbulanceStatus, AuditLog, Doctor, GovOverview, Role } from '@/types';
import type { EmergencyAgency } from '@/types/emergencyAgency';

export interface PendingDoctorCredentialRow {
  id: string;
  doctor_id: string;
  credential_type: string;
  document_number?: string | null;
  created_at: string;
  expires_at?: string | null;
  status: string;
  file?: { bucket: string; path: string; mime?: string; size_bytes?: number } | null;
  doctors?: {
    id: string;
    specialty: string;
    license_no?: string | null;
    profiles?: { full_name?: string | null } | null;
  } | null;
}

export interface AdminUserRow {
  id: string;
  full_name: string;
  role: Role;
  digital_health_id: string;
  city: string | null;
  phone: string | null;
  mfa_enabled: boolean;
  created_at: string;
}

export interface AdminFleetRow {
  id: string;
  vehicle_no: string;
  type: string;
  hospital_id: string | null;
  hospital_name: string | null;
  driver_id: string | null;
  driver_name: string | null;
  equipment: string[];
  status: AmbulanceStatus;
  updated_at: string;
}

export interface AdminResearchStudy {
  id: string;
  title: string;
  purpose: string;
  status: 'pending' | 'approved' | 'rejected';
  scope_region: string | null;
  researcher_name: string | null;
  created_at: string;
}

export interface AdminResearchQueryAudit {
  id: number;
  study_id: string;
  researcher_name: string | null;
  requested_region: string | null;
  diagnosis_filter: string | null;
  result_group_count: number;
  queried_at: string;
}

export interface AdminPlatformSetting {
  key: string;
  value: unknown;
}

export interface AdminResearchOverview {
  studies: AdminResearchStudy[];
  query_audits: AdminResearchQueryAudit[];
  settings: AdminPlatformSetting[];
}

export interface AdminAnomalies {
  ai_rate_limit_hits: number;
  sos_last_hour: number;
  pending_erasure_requests: number;
  er_diversion_hospitals: number;
}

export interface PendingGovernancePayment {
  id: string;
  patient_id: string;
  patient_name: string;
  digital_health_id: string;
  reference_type: string;
  reference_id: string;
  amount_bdt: number;
  payment_method: string;
  invoice_number: string;
  created_at: string;
}

export interface PendingGovernanceClaim {
  id: string;
  patient_id: string;
  patient_name: string;
  digital_health_id: string;
  policy_provider: string;
  policy_no: string;
  reference_type: string;
  claimed_amount_bdt: number;
  status: 'submitted' | 'in_review' | 'approved' | 'declined';
  notes: string | null;
  created_at: string;
}

export interface PendingGdprErasureRequest {
  profile_id: string;
  full_name: string;
  digital_health_id: string;
  role: Role;
  reason: string | null;
  requested_at: string;
}

export interface PendingGovernanceOverview {
  pending_payments: PendingGovernancePayment[];
  pending_claims: PendingGovernanceClaim[];
  erasure_requests: PendingGdprErasureRequest[];
}

export interface AdminHospitalOption {
  id: string;
  name: string;
  city: string | null;
}

export interface EmergencyAgencyMemberRow {
  id: string;
  agency_id: string;
  user_id: string;
  member_role: string;
  is_active: boolean;
  created_at: string;
  profiles?: {
    full_name?: string | null;
    digital_health_id?: string | null;
    role?: Role | null;
  } | null;
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function formatAuditLogsCsv(logs: AuditLog[]): string {
  const headers = ['id', 'created_at', 'actor_id', 'action', 'table_name', 'record_id', 'old_data', 'new_data'];
  const rows = logs.map((entry) =>
    [
      entry.id,
      entry.created_at,
      entry.actor_id,
      entry.action,
      entry.table_name,
      entry.record_id,
      entry.old_data,
      entry.new_data,
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return [headers.join(','), ...rows].join('\r\n');
}

const getCount = (query: PromiseLike<{ count: number | null }>) =>
  Promise.resolve(query).then((res) => res.count ?? 0);

export const adminService = {
  pendingRoleRequests: () =>
    unwrap<Array<{ id: string; full_name: string; phone: string | null; requested_role: string; created_at: string }>>(
      supabase.from('profiles')
        .select('id,full_name,phone,requested_role,created_at')
        .eq('role', 'citizen')
        .not('requested_role', 'is', null)
        .order('created_at', { ascending: true })
        .limit(100),
    ),

  resolveRoleRequest: (profileId: string, approve: boolean) =>
    unwrap(supabase.rpc('resolve_requested_role', {
      p_profile_id: profileId,
      p_approve: approve,
    })),

  pendingDoctors: () =>
    unwrap<Doctor[]>(supabase.from('doctors').select('*').eq('verification', 'pending').order('id')),

  pendingDoctorCredentials: () =>
    unwrap<PendingDoctorCredentialRow[]>(supabase.from('doctor_credentials')
      .select('*, file:file_id(bucket,path,mime,size_bytes), doctors:doctor_id(id, specialty, license_no, profiles:profile_id(full_name))')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(100)),

  openDoctorCredentialEvidence: async (credentialId: string, fallbackFile?: { bucket: string; path: string }) => {
    let bucket = fallbackFile?.bucket;
    let path = fallbackFile?.path;
    try {
      const rows = await unwrap<Array<{ bucket: string; path: string }>>(
        supabase.rpc('authorize_doctor_credential_document', { p_credential_id: credentialId }),
      );
      if (rows?.[0]) {
        bucket = rows[0].bucket;
        path = rows[0].path;
      }
    } catch {
      // Fallback to direct file metadata if migration 0039 is not yet applied
    }
    if (!bucket || !path) throw new Error('Credential evidence path unavailable');
    const result = await supabase.storage.from(bucket).createSignedUrl(path, 300);
    if (result.error || !result.data?.signedUrl) throw result.error ?? new Error('Failed to create signed URL');
    return result.data.signedUrl;
  },

  reviewDoctorCredential: (id: string, status: 'accepted' | 'rejected', notes?: string) =>
    unwrap(supabase.rpc('review_doctor_credential', {
      p_credential_id: id,
      p_status: status,
      p_notes: notes || null,
    })),

  verifyDoctor: (id: string, approve: boolean, reason?: string) =>
    unwrap(supabase.rpc('set_doctor_verification', {
      p_doctor_id: id,
      p_status: approve ? 'verified' : 'rejected',
      p_reason: reason || null,
    })),

  pendingFacilities: () =>
    unwrap<Array<{
      kind: 'hospital' | 'laboratory' | 'pharmacy' | 'blood_bank';
      id: string;
      name: string;
      license_no: string;
      city: string | null;
      owner_id: string;
      owner_name: string | null;
      created_at: string;
    }>>(supabase.rpc('get_pending_facilities')),

  verifyFacility: (kind: 'hospital' | 'laboratory' | 'pharmacy' | 'blood_bank', facilityId: string, approve: boolean, reason?: string) =>
    unwrap(supabase.rpc('verify_facility', {
      p_kind: kind,
      p_facility_id: facilityId,
      p_status: approve ? 'verified' : 'rejected',
      p_reason: reason || null,
    })),

  auditLog: (offset = 0) =>
    unwrap<AuditLog[]>(supabase.from('audit_logs').select('*')
      .order('created_at', { ascending: false }).range(offset, offset + 49)),

  govOverview: async (): Promise<GovOverview> => {
    const rpcResult = await supabase.rpc('get_gov_analytics_overview');
    if (!rpcResult.error && rpcResult.data) {
      return rpcResult.data as GovOverview;
    }

    // Fallback if migration 0039 has not yet been applied
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    const [citizens, doctors, hospitals, appointmentsToday, activeEmergencies, waitingRecipients, activeDonors] =
      await Promise.all([
        getCount(supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'citizen')),
        getCount(supabase.from('doctors').select('id', { count: 'exact', head: true }).eq('verification', 'verified')),
        getCount(supabase.from('hospitals').select('id', { count: 'exact', head: true }).eq('verification', 'verified')),
        getCount(supabase.from('appointments').select('id', { count: 'exact', head: true }).gte('scheduled_at', todayStart.toISOString())),
        getCount(supabase.from('emergencies').select('id', { count: 'exact', head: true }).in('status', ['active', 'dispatched', 'on_scene', 'transporting'])),
        getCount(supabase.from('organ_recipients').select('id', { count: 'exact', head: true }).eq('status', 'waiting')),
        getCount(supabase.from('organ_donors').select('id', { count: 'exact', head: true }).eq('status', 'active')),
      ]);
    const inv = await supabase.from('blood_inventory').select('units_available');
    const bloodUnits = ((inv.data ?? []) as Array<{ units_available: number }>).reduce((a, r) => a + r.units_available, 0);
    return { citizens, doctors, hospitals, appointmentsToday, activeEmergencies, bloodUnits, waitingRecipients, activeDonors };
  },

  listUsers: (query?: string) =>
    unwrap<AdminUserRow[]>(supabase.rpc('get_admin_users', { p_query: query?.trim() || null })),

  setUserRole: (profileId: string, role: Role) =>
    unwrap<string>(supabase.rpc('admin_set_user_role', {
      p_profile_id: profileId,
      p_role: role,
    })),

  findUserByDhi: async (digitalHealthId: string): Promise<AdminUserRow> => {
    const normalized = digitalHealthId.trim().toUpperCase();
    if (!normalized) throw new Error('Digital Health ID is required');
    const users = await unwrap<AdminUserRow[]>(supabase.rpc('get_admin_users', { p_query: normalized }));
    const match = (users ?? []).find((u) => u.digital_health_id?.trim().toUpperCase() === normalized);
    if (!match) throw new Error(`No user found for Digital Health ID ${normalized}`);
    return match;
  },

  grantResponderRoleByDhi: async (digitalHealthId: string): Promise<AdminUserRow> => {
    const user = await adminService.findUserByDhi(digitalHealthId);
    if (user.role === 'admin' || user.role === 'super_admin') {
      throw new Error('Administrative profiles cannot be converted to emergency responders');
    }
    if (user.role !== 'emergency_responder') {
      await unwrap<string>(supabase.rpc('admin_set_user_role', {
        p_profile_id: user.id,
        p_role: 'emergency_responder',
      }));
    }
    return { ...user, role: 'emergency_responder' };
  },

  assignEmergencyAgencyMemberByDhi: async (input: {
    agencyId: string;
    digitalHealthId: string;
    active?: boolean;
    memberRole?: string;
    grantResponderRole?: boolean;
  }) => {
    if (!input.agencyId) throw new Error('Emergency agency is required');
    const user = await adminService.findUserByDhi(input.digitalHealthId);
    if (input.grantResponderRole && user.role !== 'emergency_responder') {
      if (user.role === 'admin' || user.role === 'super_admin') {
        throw new Error('Administrative profiles cannot be assigned as emergency responders');
      }
      await unwrap<string>(supabase.rpc('admin_set_user_role', {
        p_profile_id: user.id,
        p_role: 'emergency_responder',
      }));
    }
    return unwrap(supabase.rpc('set_emergency_agency_member', {
      p_agency_id: input.agencyId,
      p_user_id: user.id,
      p_active: input.active ?? true,
      p_member_role: input.memberRole?.trim() || 'responder',
    }));
  },

  listEmergencyAgencies: () =>
    unwrap<EmergencyAgency[]>(
      supabase
        .from('emergency_agencies')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100),
    ),

  listEmergencyAgencyMembers: () =>
    unwrap<EmergencyAgencyMemberRow[]>(
      supabase
        .from('emergency_agency_members')
        .select('id, agency_id, user_id, member_role, is_active, created_at, profiles:user_id(full_name, digital_health_id, role)')
        .order('created_at', { ascending: false })
        .limit(200)
        .returns<EmergencyAgencyMemberRow[]>(),
    ),

  listFleet: () =>
    unwrap<AdminFleetRow[]>(supabase.rpc('get_admin_fleet')),

  upsertAmbulance: (input: {
    vehicleNo: string;
    type: 'bls' | 'als' | 'icu';
    hospitalId?: string | null;
    driverDhi?: string | null;
    equipment?: string[];
    status: AmbulanceStatus;
  }) => {
    const vehicleNo = input.vehicleNo.trim().toUpperCase();
    if (!vehicleNo) return Promise.reject(new Error('Vehicle number is required'));
    return unwrap<AdminFleetRow>(supabase.rpc('admin_upsert_ambulance', {
      p_vehicle_no: vehicleNo,
      p_type: input.type,
      p_hospital_id: input.hospitalId?.trim() || null,
      p_driver_dhi: input.driverDhi?.trim().toUpperCase() || null,
      p_equipment: (input.equipment ?? []).map((item) => item.trim()).filter(Boolean),
      p_status: input.status,
    }));
  },

  listVerifiedHospitals: () =>
    unwrap<AdminHospitalOption[]>(
      supabase
        .from('hospitals')
        .select('id, name, city')
        .eq('verification', 'verified')
        .order('name', { ascending: true })
        .limit(200),
    ),

  getResearchOverview: () =>
    unwrap<AdminResearchOverview>(supabase.rpc('get_admin_research_overview')),

  reviewResearchStudy: (studyId: string, status: 'pending' | 'approved' | 'rejected', scopeRegion = 'national') =>
    unwrap<string>(supabase.rpc('admin_review_research_study', {
      p_study_id: studyId,
      p_status: status,
      p_scope_region: scopeRegion.trim() || 'national',
    })),

  upsertSetting: (key: string, value: unknown) => {
    const normalizedKey = key.trim();
    if (!normalizedKey) return Promise.reject(new Error('Setting key is required'));
    return unwrap<void>(supabase.rpc('admin_upsert_setting', {
      p_key: normalizedKey,
      p_value: value ?? {},
    }));
  },

  getAnomalies: () =>
    unwrap<AdminAnomalies>(supabase.rpc('get_admin_anomalies')),

  getPendingGovernance: () =>
    unwrap<PendingGovernanceOverview>(supabase.rpc('admin_list_pending_governance')),

  verifyCarePayment: (paymentId: string, approve: boolean) =>
    unwrap(supabase.rpc('admin_verify_care_payment', {
      p_payment_id: paymentId,
      p_approve: approve,
    })),

  adjudicateInsuranceClaim: (
    claimId: string,
    status: 'in_review' | 'approved' | 'declined',
    approvedAmountBdt = 0,
    notes?: string,
  ) =>
    unwrap(supabase.rpc('admin_adjudicate_insurance_claim', {
      p_claim_id: claimId,
      p_status: status,
      p_approved_amount_bdt: approvedAmountBdt,
      p_notes: notes?.trim() || null,
    })),

  executeGdprErasure: async (profileId: string, notes?: string): Promise<string> => {
    const { data, error } = await supabase.functions.invoke<{
      erased?: boolean;
      profileId?: string;
      error?: string;
    }>('admin-gdpr-erasure', {
      body: { profileId, notes: notes?.trim() || null },
    });
    if (error) {
      throw new Error(error.message || 'GDPR erasure service failed');
    }
    if (!data?.erased) {
      throw new Error(data?.error || 'GDPR erasure did not complete');
    }
    return data.profileId ?? profileId;
  },
};
