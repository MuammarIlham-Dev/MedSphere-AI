import { useRef, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Tabs } from '@/components/ui/Tabs';
import { KpiCard, PageHeader } from '@/components/ui/KpiCard';
import { PageTransition } from '@/components/transitions/PageTransition';
import {
  IoShieldCheckmarkOutline,
  IoDocumentTextOutline,
  IoBusinessOutline,
  IoPeopleOutline,
  IoWarningOutline,
} from 'react-icons/io5';
import {
  useAuditLog,
  usePendingDoctors,
  usePendingDoctorCredentials,
  usePendingRoleRequests,
  usePendingFacilities,
  useAdminAnomalies,
} from '@/hooks/queries/useAdminQueries';
import { useAuthStore } from '@/stores/authStore';
import { useReveal } from '@/lib/gsap';
import { AdminVerificationTab } from '@/components/admin/AdminVerificationTab';
import { AdminEmergencyTab } from '@/components/admin/AdminEmergencyTab';
import { AdminResearchTab } from '@/components/admin/AdminResearchTab';
import { AdminUsersTab } from '@/components/admin/AdminUsersTab';
import { AdminAuditTab } from '@/components/admin/AdminAuditTab';
import { AdminGovernanceTab } from '@/components/admin/AdminGovernanceTab';

type AdminTab = 'verification' | 'emergency' | 'research' | 'governance' | 'users' | 'audit';

export default function AdminDashboard() {
  const [activeTab, setActiveTab] = useState<AdminTab>('verification');
  const [auditOffset, setAuditOffset] = useState(0);
  const [userSearchInput, setUserSearchInput] = useState('');
  const [submittedUserQuery, setSubmittedUserQuery] = useState('');

  const { data: pending, isLoading } = usePendingDoctors();
  const { data: pendingFacilities } = usePendingFacilities();
  const { data: roleRequests } = usePendingRoleRequests();
  const { data: pendingCredentials } = usePendingDoctorCredentials();
  const { data: audit, isLoading: loadingAudit } = useAuditLog(auditOffset);
  const { data: anomalies } = useAdminAnomalies();

  const currentProfile = useAuthStore((s) => s.profile);
  const rootRef = useRef<HTMLDivElement>(null);
  useReveal(rootRef);

  const anomalyTotal =
    (anomalies?.ai_rate_limit_hits ?? 0) +
    (anomalies?.sos_last_hour ?? 0) +
    (anomalies?.pending_erasure_requests ?? 0) +
    (anomalies?.er_diversion_hospitals ?? 0);

  return (
    <PageTransition>
      <div ref={rootRef}>
        <PageHeader
          title="Platform administration"
          subtitle="Verification, emergency fleet governance, research ethics, billing/GDPR compliance, access control and audit"
        />

        <div
          className={`mb-5 rounded-2xl border p-4 ${
            (anomalies?.ai_rate_limit_hits ?? 0) > 0 ||
            (anomalies?.pending_erasure_requests ?? 0) > 0 ||
            (anomalies?.er_diversion_hospitals ?? 0) > 0
              ? 'border-amber-300 bg-amber-50/70 dark:border-amber-800/70 dark:bg-amber-950/30'
              : 'border-slate-200/80 bg-surface dark:border-white/10 dark:bg-surface-dark-soft'
          }`}
          role="region"
          aria-label="Security and operational anomalies"
        >
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-2.5">
              <IoWarningOutline className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Security &amp; operational anomaly monitor
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Live telemetry across AI rate-limit enforcement, SOS volume, GDPR erasure queue, and ER diversions
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={(anomalies?.ai_rate_limit_hits ?? 0) > 0 ? 'warning' : 'neutral'}>
                AI quota hits: {anomalies?.ai_rate_limit_hits ?? 0}
              </Badge>
              <Badge tone={(anomalies?.sos_last_hour ?? 0) >= 10 ? 'danger' : 'info'}>
                SOS (1h): {anomalies?.sos_last_hour ?? 0}
              </Badge>
              <Badge tone={(anomalies?.pending_erasure_requests ?? 0) > 0 ? 'danger' : 'neutral'}>
                GDPR erasure: {anomalies?.pending_erasure_requests ?? 0}
              </Badge>
              <Badge tone={(anomalies?.er_diversion_hospitals ?? 0) > 0 ? 'warning' : 'success'}>
                ER diversion hospitals: {anomalies?.er_diversion_hospitals ?? 0}
              </Badge>
            </div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            label="Pending doctor verifications"
            value={pending?.length ?? 0}
            icon={<IoShieldCheckmarkOutline className="h-5 w-5" />}
          />
          <KpiCard
            label="Pending facilities"
            value={pendingFacilities?.length ?? 0}
            icon={<IoBusinessOutline className="h-5 w-5" />}
          />
          <KpiCard
            label="Pending role requests"
            value={roleRequests?.length ?? 0}
            icon={<IoPeopleOutline className="h-5 w-5" />}
          />
          <KpiCard
            label="Audit events & alerts"
            value={`${audit?.length ?? 0} · ${anomalyTotal} alerts`}
            icon={<IoDocumentTextOutline className="h-5 w-5" />}
          />
        </div>

        <div className="mt-6 overflow-x-auto pb-1">
          <Tabs<AdminTab>
            tabs={[
              { id: 'verification', label: 'Verification & Onboarding' },
              { id: 'emergency', label: 'Emergency Fleet & Agencies' },
              { id: 'research', label: 'Research Ethics & Quotas' },
              { id: 'governance', label: 'Payments, Claims & GDPR' },
              { id: 'users', label: 'Users & Roles' },
              { id: 'audit', label: 'Audit Logs & Anomalies' },
            ]}
            active={activeTab}
            onChange={setActiveTab}
          />
        </div>

        {activeTab === 'verification' && (
          <AdminVerificationTab
            pending={pending ?? []}
            isLoading={isLoading}
            pendingFacilities={pendingFacilities ?? []}
            roleRequests={roleRequests ?? []}
            pendingCredentials={pendingCredentials ?? []}
          />
        )}
        {activeTab === 'emergency' && <AdminEmergencyTab />}
        {activeTab === 'research' && <AdminResearchTab />}
        {activeTab === 'governance' && <AdminGovernanceTab />}
        {activeTab === 'users' && (
          <AdminUsersTab
            searchInput={userSearchInput}
            onSearchInputChange={setUserSearchInput}
            submittedQuery={submittedUserQuery}
            onSubmitQuery={setSubmittedUserQuery}
            currentProfileId={currentProfile?.id}
          />
        )}
        {activeTab === 'audit' && (
          <AdminAuditTab
            audit={audit ?? []}
            isLoading={loadingAudit}
            offset={auditOffset}
            onOffsetChange={setAuditOffset}
            anomalies={anomalies}
          />
        )}
      </div>
    </PageTransition>
  );
}
