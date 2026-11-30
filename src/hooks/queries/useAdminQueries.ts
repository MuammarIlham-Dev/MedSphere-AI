import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { adminService } from '@/services/admin.service';
import { emergencyAgencyService } from '@/services/emergencyAgency.service';
import { useUiStore } from '@/stores/uiStore';
import type { AmbulanceStatus, Role } from '@/types';
import type { EmergencyAgencyType } from '@/types/emergencyAgency';

export function usePendingRoleRequests() {
  return useQuery({ queryKey: ['pending-role-requests'], queryFn: adminService.pendingRoleRequests });
}

export function useResolveRoleRequest() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ profileId, approve }: { profileId: string; approve: boolean }) =>
      adminService.resolveRoleRequest(profileId, approve),
    onSuccess: (_data, variables) => {
      toast('success', variables.approve ? 'Professional role provisioned' : 'Role request rejected');
      void qc.invalidateQueries({ queryKey: ['pending-role-requests'] });
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Role request update failed'),
  });
}

export function usePendingDoctors() {
  return useQuery({ queryKey: ['pending-doctors'], queryFn: adminService.pendingDoctors });
}

export function usePendingDoctorCredentials() {
  return useQuery({ queryKey: ['pending-doctor-credentials'], queryFn: adminService.pendingDoctorCredentials });
}

export function useReviewDoctorCredential() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ id, status, notes }: { id: string; status: 'accepted' | 'rejected'; notes?: string }) =>
      adminService.reviewDoctorCredential(id, status, notes),
    onSuccess: () => {
      toast('success', 'Credential review saved');
      void qc.invalidateQueries({ queryKey: ['pending-doctor-credentials'] });
      void qc.invalidateQueries({ queryKey: ['pending-doctors'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Credential review failed'),
  });
}

export function useVerifyDoctor() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ id, approve, reason }: { id: string; approve: boolean; reason?: string }) => adminService.verifyDoctor(id, approve, reason),
    onSuccess: (_d, v) => {
      toast('success', v.approve ? 'Doctor verified' : 'Application rejected');
      void qc.invalidateQueries({ queryKey: ['pending-doctors'] });
    },
  });
}

export function useAuditLog(offset = 0) {
  return useQuery({ queryKey: ['audit', offset], queryFn: () => adminService.auditLog(offset) });
}

export function useGovOverview() {
  return useQuery({ queryKey: ['gov-overview'], queryFn: adminService.govOverview, refetchInterval: 60_000 });
}

export function usePendingFacilities() {
  return useQuery({ queryKey: ['pending-facilities'], queryFn: adminService.pendingFacilities });
}

export function useVerifyFacility() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ kind, id, approve, reason }: {
      kind: 'hospital' | 'laboratory' | 'pharmacy' | 'blood_bank';
      id: string;
      approve: boolean;
      reason?: string;
    }) => adminService.verifyFacility(kind, id, approve, reason),
    onSuccess: (_d, vars) => {
      toast('success', vars.approve ? 'Facility verified and activated' : 'Facility application rejected');
      void qc.invalidateQueries({ queryKey: ['pending-facilities'] });
      void qc.invalidateQueries({ queryKey: ['admin-hospitals'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to update facility verification'),
  });
}

export function useAdminUsers(query: string) {
  return useQuery({
    queryKey: ['admin-users', query],
    queryFn: () => adminService.listUsers(query),
  });
}

export function useAdminSetUserRole() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ profileId, role }: { profileId: string; role: Role }) =>
      adminService.setUserRole(profileId, role),
    onSuccess: (_d, vars) => {
      toast('success', `User role updated to ${vars.role.replace(/_/g, ' ')}`);
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      void qc.invalidateQueries({ queryKey: ['emergency-agency-members'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to update user role'),
  });
}

export function useEmergencyAgencies() {
  return useQuery({
    queryKey: ['emergency-agencies'],
    queryFn: adminService.listEmergencyAgencies,
  });
}

export function useEmergencyAgencyMembers() {
  return useQuery({
    queryKey: ['emergency-agency-members'],
    queryFn: adminService.listEmergencyAgencyMembers,
  });
}

export function useCreateEmergencyAgency() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      name: string;
      agencyType: EmergencyAgencyType;
      licenseNo: string;
      phone?: string;
      city?: string;
      lat?: number;
      lng?: number;
    }) => emergencyAgencyService.createAgency(input),
    onSuccess: () => {
      toast('success', 'Emergency agency created and verified');
      void qc.invalidateQueries({ queryKey: ['emergency-agencies'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Failed to create emergency agency'),
  });
}

export function useGrantResponderRoleByDhi() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (digitalHealthId: string) => adminService.grantResponderRoleByDhi(digitalHealthId),
    onSuccess: (user) => {
      toast('success', `Granted emergency responder role to ${user.full_name}`);
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Failed to grant emergency responder role'),
  });
}

export function useAssignAgencyMemberByDhi() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      agencyId: string;
      digitalHealthId: string;
      active?: boolean;
      memberRole?: string;
      grantResponderRole?: boolean;
    }) => adminService.assignEmergencyAgencyMemberByDhi(input),
    onSuccess: () => {
      toast('success', 'Agency responder assignment updated');
      void qc.invalidateQueries({ queryKey: ['emergency-agency-members'] });
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Failed to update agency responder'),
  });
}

export function useAdminFleet() {
  return useQuery({
    queryKey: ['admin-fleet'],
    queryFn: adminService.listFleet,
  });
}

export function useAdminHospitals() {
  return useQuery({
    queryKey: ['admin-hospitals'],
    queryFn: adminService.listVerifiedHospitals,
  });
}

export function useUpsertAmbulance() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: {
      vehicleNo: string;
      type: 'bls' | 'als' | 'icu';
      hospitalId?: string | null;
      driverDhi?: string | null;
      equipment?: string[];
      status: AmbulanceStatus;
    }) => adminService.upsertAmbulance(input),
    onSuccess: (_d, vars) => {
      toast('success', `Ambulance ${vars.vehicleNo.toUpperCase()} saved`);
      void qc.invalidateQueries({ queryKey: ['admin-fleet'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Failed to save ambulance'),
  });
}

export function useAdminResearchOverview() {
  return useQuery({
    queryKey: ['admin-research-overview'],
    queryFn: adminService.getResearchOverview,
  });
}

export function useReviewResearchStudy() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ studyId, status, scopeRegion }: {
      studyId: string;
      status: 'pending' | 'approved' | 'rejected';
      scopeRegion: string;
    }) => adminService.reviewResearchStudy(studyId, status, scopeRegion),
    onSuccess: (_d, vars) => {
      toast('success', `Research study marked ${vars.status}`);
      void qc.invalidateQueries({ queryKey: ['admin-research-overview'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Failed to review research study'),
  });
}

export function useUpsertPlatformSetting() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: unknown }) =>
      adminService.upsertSetting(key, value),
    onSuccess: (_d, vars) => {
      toast('success', `Setting "${vars.key}" saved`);
      void qc.invalidateQueries({ queryKey: ['admin-research-overview'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Failed to save platform setting'),
  });
}

export function useAdminAnomalies() {
  return useQuery({
    queryKey: ['admin-anomalies'],
    queryFn: adminService.getAnomalies,
    refetchInterval: 60_000,
  });
}

export function usePendingGovernance() {
  return useQuery({
    queryKey: ['admin-pending-governance'],
    queryFn: adminService.getPendingGovernance,
  });
}

export function useVerifyCarePayment() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ paymentId, approve }: { paymentId: string; approve: boolean }) =>
      adminService.verifyCarePayment(paymentId, approve),
    onSuccess: (_d, vars) => {
      toast('success', vars.approve ? 'Clinic payment verified as paid' : 'Payment settlement declined');
      void qc.invalidateQueries({ queryKey: ['admin-pending-governance'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to verify payment'),
  });
}

export function useAdjudicateInsuranceClaim() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({
      claimId,
      status,
      approvedAmountBdt,
      notes,
    }: {
      claimId: string;
      status: 'in_review' | 'approved' | 'declined';
      approvedAmountBdt?: number;
      notes?: string;
    }) => adminService.adjudicateInsuranceClaim(claimId, status, approvedAmountBdt ?? 0, notes),
    onSuccess: (_d, vars) => {
      toast('success', `Insurance claim marked ${vars.status.replace('_', ' ')}`);
      void qc.invalidateQueries({ queryKey: ['admin-pending-governance'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to adjudicate claim'),
  });
}

export function useExecuteGdprErasure() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ profileId, notes }: { profileId: string; notes?: string }) =>
      adminService.executeGdprErasure(profileId, notes),
    onSuccess: () => {
      toast('success', 'GDPR account erasure executed and audited');
      void qc.invalidateQueries({ queryKey: ['admin-pending-governance'] });
      void qc.invalidateQueries({ queryKey: ['admin-anomalies'] });
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to execute GDPR erasure'),
  });
}
