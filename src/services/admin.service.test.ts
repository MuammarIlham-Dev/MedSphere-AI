import { describe, it, expect, vi, beforeEach } from 'vitest';
import { adminService, escapeCsvCell, formatAuditLogsCsv } from './admin.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
    functions: {
      invoke: vi.fn().mockResolvedValue({ data: { erased: true }, error: null }),
    },
    storage: {
      from: vi.fn(),
    },
  },
}));

describe('admin.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('routes role provisioning, credential review, and doctor verification through RPCs', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { ok: true }, error: null } as never);

    await adminService.resolveRoleRequest('p1', true);
    await adminService.reviewDoctorCredential('cred-1', 'accepted', 'Verified');
    await adminService.verifyDoctor('doc-1', false, 'Incomplete license');

    expect(supabase.rpc).toHaveBeenCalledWith('resolve_requested_role', { p_profile_id: 'p1', p_approve: true });
    expect(supabase.rpc).toHaveBeenCalledWith('review_doctor_credential', {
      p_credential_id: 'cred-1',
      p_status: 'accepted',
      p_notes: 'Verified',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('set_doctor_verification', {
      p_doctor_id: 'doc-1',
      p_status: 'rejected',
      p_reason: 'Incomplete license',
    });
  });

  it('uses get_gov_analytics_overview RPC and creates signed URLs for credential evidence', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: { citizens: 10, doctors: 2, hospitals: 1 }, error: null } as never)
      .mockResolvedValueOnce({ data: [{ bucket: 'documents', path: 'u/cred.pdf' }], error: null } as never);

    const overview = await adminService.govOverview();
    expect(overview.citizens).toBe(10);

    const createSignedUrl = vi.fn().mockResolvedValueOnce({
      data: { signedUrl: 'https://signed.example/cred.pdf' },
      error: null,
    });
    vi.mocked(supabase.storage.from).mockReturnValueOnce({ createSignedUrl } as never);

    const url = await adminService.openDoctorCredentialEvidence('cred-1');
    expect(url).toBe('https://signed.example/cred.pdf');
    expect(supabase.storage.from).toHaveBeenCalledWith('documents');
  });

  it('lists pending healthcare facilities and routes admin verification through verify_facility', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({
        data: [{ kind: 'pharmacy', id: 'ph-1', name: 'WellCare', license_no: 'PH-101', city: 'Dhaka', owner_id: 'u1', owner_name: 'Tariq', created_at: '2026-11-27T00:00:00Z' }],
        error: null,
      } as never)
      .mockResolvedValueOnce({ data: { ok: true }, error: null } as never);

    const pending = await adminService.pendingFacilities();
    expect(pending).toHaveLength(1);
    expect(supabase.rpc).toHaveBeenCalledWith('get_pending_facilities');

    await adminService.verifyFacility('pharmacy', 'ph-1', true, 'License matched');
    expect(supabase.rpc).toHaveBeenCalledWith('verify_facility', {
      p_kind: 'pharmacy',
      p_facility_id: 'ph-1',
      p_status: 'verified',
      p_reason: 'License matched',
    });
  });

  it('supports user lookup, role updates, and DHI responder onboarding via RPCs', async () => {
    const userRow = {
      id: 'u-resp-1',
      full_name: 'Nadia Karim',
      role: 'citizen',
      digital_health_id: 'MSH-ABC1234567',
      city: 'Dhaka',
      phone: '+8801700000000',
      mfa_enabled: true,
      created_at: '2026-11-28T00:00:00Z',
    };

    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: [userRow], error: null } as never)
      .mockResolvedValueOnce({ data: 'u-resp-1', error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'm-1' }, error: null } as never)
      .mockResolvedValueOnce({ data: [userRow], error: null } as never)
      .mockResolvedValueOnce({ data: 'u-resp-1', error: null } as never);

    await adminService.assignEmergencyAgencyMemberByDhi({
      agencyId: 'ag-1',
      digitalHealthId: ' msh-abc1234567 ',
      memberRole: 'lead',
      active: true,
      grantResponderRole: true,
    });

    expect(supabase.rpc).toHaveBeenNthCalledWith(1, 'get_admin_users', { p_query: 'MSH-ABC1234567' });
    expect(supabase.rpc).toHaveBeenNthCalledWith(2, 'admin_set_user_role', {
      p_profile_id: 'u-resp-1',
      p_role: 'emergency_responder',
    });
    expect(supabase.rpc).toHaveBeenNthCalledWith(3, 'set_emergency_agency_member', {
      p_agency_id: 'ag-1',
      p_user_id: 'u-resp-1',
      p_active: true,
      p_member_role: 'lead',
    });

    await adminService.listUsers('Nadia');
    await adminService.setUserRole('u-resp-1', 'doctor');
    expect(supabase.rpc).toHaveBeenNthCalledWith(4, 'get_admin_users', { p_query: 'Nadia' });
    expect(supabase.rpc).toHaveBeenNthCalledWith(5, 'admin_set_user_role', {
      p_profile_id: 'u-resp-1',
      p_role: 'doctor',
    });
  });

  it('prevents converting admin profiles into emergency responders', async () => {
    vi.mocked(supabase.rpc).mockResolvedValueOnce({
      data: [{
        id: 'u-admin',
        full_name: 'Admin User',
        role: 'super_admin',
        digital_health_id: 'MSH-ADMIN00001',
        city: 'Dhaka',
        phone: null,
        mfa_enabled: true,
        created_at: '2026-11-28T00:00:00Z',
      }],
      error: null,
    } as never);

    await expect(adminService.grantResponderRoleByDhi('MSH-ADMIN00001')).rejects.toThrow(
      'Administrative profiles cannot be converted to emergency responders',
    );
  });

  it('manages ambulance fleet, research ethics, platform settings, and anomalies via RPCs', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: [{ id: 'amb-1', vehicle_no: 'DHK-AMB-101' }], error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'amb-1', vehicle_no: 'DHK-AMB-101' }, error: null } as never)
      .mockResolvedValueOnce({ data: { studies: [], query_audits: [], settings: [] }, error: null } as never)
      .mockResolvedValueOnce({ data: 'study-1', error: null } as never)
      .mockResolvedValueOnce({ data: null, error: null } as never)
      .mockResolvedValueOnce({
        data: { ai_rate_limit_hits: 2, sos_last_hour: 4, pending_erasure_requests: 1, er_diversion_hospitals: 0 },
        error: null,
      } as never);

    const fleet = await adminService.listFleet();
    expect(fleet).toHaveLength(1);
    expect(supabase.rpc).toHaveBeenCalledWith('get_admin_fleet');

    await adminService.upsertAmbulance({
      vehicleNo: ' dhk-amb-101 ',
      type: 'icu',
      hospitalId: 'hosp-1',
      driverDhi: 'msh-drv01',
      equipment: ['Ventilator', ' AED ', ''],
      status: 'available',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('admin_upsert_ambulance', {
      p_vehicle_no: 'DHK-AMB-101',
      p_type: 'icu',
      p_hospital_id: 'hosp-1',
      p_driver_dhi: 'MSH-DRV01',
      p_equipment: ['Ventilator', 'AED'],
      p_status: 'available',
    });

    await adminService.getResearchOverview();
    expect(supabase.rpc).toHaveBeenCalledWith('get_admin_research_overview');

    await adminService.reviewResearchStudy('study-1', 'approved', 'dhaka');
    expect(supabase.rpc).toHaveBeenCalledWith('admin_review_research_study', {
      p_study_id: 'study-1',
      p_status: 'approved',
      p_scope_region: 'dhaka',
    });

    await adminService.upsertSetting('ai_quota', { limit: 30 });
    expect(supabase.rpc).toHaveBeenCalledWith('admin_upsert_setting', {
      p_key: 'ai_quota',
      p_value: { limit: 30 },
    });

    const anomalies = await adminService.getAnomalies();
    expect(anomalies.ai_rate_limit_hits).toBe(2);
    expect(supabase.rpc).toHaveBeenCalledWith('get_admin_anomalies');
  });

  it('routes pending payment verification, insurance claim adjudication, and GDPR erasure properly', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({
        data: { pending_payments: [], pending_claims: [], erasure_requests: [] },
        error: null,
      } as never)
      .mockResolvedValueOnce({ data: { id: 'pay-1', status: 'paid' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'cl-1', status: 'approved' }, error: null } as never);
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
      data: { erased: true, profileId: 'u-erase-1' },
      error: null,
    } as never);

    const gov = await adminService.getPendingGovernance();
    expect(gov.pending_payments).toEqual([]);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_list_pending_governance');

    await adminService.verifyCarePayment('pay-1', true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_verify_care_payment', {
      p_payment_id: 'pay-1',
      p_approve: true,
    });

    await adminService.adjudicateInsuranceClaim('cl-1', 'approved', 1500, ' Verified receipt ');
    expect(supabase.rpc).toHaveBeenCalledWith('admin_adjudicate_insurance_claim', {
      p_claim_id: 'cl-1',
      p_status: 'approved',
      p_approved_amount_bdt: 1500,
      p_notes: 'Verified receipt',
    });

    const erasedId = await adminService.executeGdprErasure('u-erase-1', ' Completed ');
    expect(erasedId).toBe('u-erase-1');
    expect(supabase.functions.invoke).toHaveBeenCalledWith('admin-gdpr-erasure', {
      body: { profileId: 'u-erase-1', notes: 'Completed' },
    });

    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
      data: null,
      error: new Error('Edge 502'),
    } as never);
    await expect(adminService.executeGdprErasure('u-erase-1')).rejects.toThrow('Edge 502');

    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
      data: { erased: false, error: 'Auth ban failed' },
      error: null,
    } as never);
    await expect(adminService.executeGdprErasure('u-erase-1')).rejects.toThrow('Auth ban failed');
  });

  it('formats audit logs into RFC-4180 compliant CSV with escaped quotes, commas, and newlines', () => {
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell('plain')).toBe('plain');
    expect(escapeCsvCell('a,"b"\nc')).toBe('"a,""b""\nc"');

    const csv = formatAuditLogsCsv([
      {
        id: 42,
        actor_id: 'u-1',
        action: 'user.role_updated',
        table_name: 'profiles',
        record_id: 'rec-1',
        old_data: { role: 'citizen', note: 'line1\nline2' },
        new_data: { role: 'doctor', note: 'ok, "verified"' },
        created_at: '2026-11-28T10:00:00Z',
      },
    ]);

    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('id,created_at,actor_id,action,table_name,record_id,old_data,new_data');
    expect(lines[1]).toContain('42,2026-11-28T10:00:00Z,u-1,user.role_updated,profiles,rec-1,');
    expect(lines[1]).toContain('"{""role"":""citizen"",""note"":""line1\\nline2""}"');
    expect(lines[1]).toContain('"{""role"":""doctor"",""note"":""ok, \\""verified\\""""}"');
  });
});
