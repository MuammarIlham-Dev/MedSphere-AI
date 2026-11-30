import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { EmptyState, Skeleton } from '@/components/ui/KpiCard';
import { formatDateTime } from '@/lib/utils';
import { adminService, type PendingDoctorCredentialRow } from '@/services/admin.service';
import {
  useReviewDoctorCredential,
  useVerifyDoctor,
  useResolveRoleRequest,
  useVerifyFacility,
} from '@/hooks/queries/useAdminQueries';
import { useUiStore } from '@/stores/uiStore';
import type { Doctor } from '@/types';

interface PendingFacilityRow {
  kind: 'hospital' | 'laboratory' | 'pharmacy' | 'blood_bank';
  id: string;
  name: string;
  license_no: string;
  city: string | null;
  owner_id: string;
  owner_name: string | null;
  created_at: string;
}

interface PendingRoleRequestRow {
  id: string;
  full_name: string;
  phone: string | null;
  requested_role: string;
  created_at: string;
}

export function AdminVerificationTab({
  pending,
  isLoading,
  pendingFacilities,
  roleRequests,
  pendingCredentials,
}: {
  pending: Doctor[];
  isLoading: boolean;
  pendingFacilities: PendingFacilityRow[];
  roleRequests: PendingRoleRequestRow[];
  pendingCredentials: PendingDoctorCredentialRow[];
}) {
  const verify = useVerifyDoctor();
  const verifyFacility = useVerifyFacility();
  const reviewCredential = useReviewDoctorCredential();
  const resolveRoleRequest = useResolveRoleRequest();
  const toast = useUiStore((s) => s.toast);

  return (
    <div className="mt-6 grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader
          title="Facility verification queue"
          subtitle="Hospitals, laboratories, pharmacies and blood banks awaiting activation"
        />
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {pendingFacilities.map((f) => (
            <li
              key={`${f.kind}-${f.id}`}
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="text-sm font-medium">
                  {f.name} · <span className="capitalize text-brand-600">{f.kind.replace('_', ' ')}</span>
                </p>
                <p className="text-xs text-slate-400">
                  License {f.license_no}
                  {f.city ? ` · ${f.city}` : ''}
                  {f.owner_name ? ` · Owner ${f.owner_name}` : ''}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="success"
                  loading={verifyFacility.isPending}
                  onClick={() => verifyFacility.mutate({ kind: f.kind, id: f.id, approve: true })}
                >
                  Verify
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={verifyFacility.isPending}
                  onClick={() =>
                    verifyFacility.mutate({
                      kind: f.kind,
                      id: f.id,
                      approve: false,
                      reason: 'Facility documentation requires review.',
                    })
                  }
                >
                  Reject
                </Button>
              </div>
            </li>
          ))}
          {pendingFacilities.length === 0 && (
            <li className="p-5">
              <EmptyState title="No facilities pending review" />
            </li>
          )}
        </ul>
      </Card>

      <Card>
        <CardHeader
          title="Professional role requests"
          subtitle="Signup requests are non-authoritative until an administrator provisions the role"
        />
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {roleRequests.map((request) => (
            <li
              key={request.id}
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="text-sm font-medium">
                  {request.full_name} · {request.requested_role.replace('_', ' ')}
                </p>
                <p className="text-xs text-slate-400">
                  {request.phone ?? 'No phone'} · Requested {formatDateTime(request.created_at)}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="success"
                  loading={resolveRoleRequest.isPending}
                  onClick={() => resolveRoleRequest.mutate({ profileId: request.id, approve: true })}
                >
                  Provision
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={resolveRoleRequest.isPending}
                  onClick={() => resolveRoleRequest.mutate({ profileId: request.id, approve: false })}
                >
                  Reject
                </Button>
              </div>
            </li>
          ))}
          {roleRequests.length === 0 && (
            <li className="p-5">
              <EmptyState title="No pending role requests" />
            </li>
          )}
        </ul>
      </Card>

      <Card>
        <CardHeader
          title="Credential evidence queue"
          subtitle="Review uploaded professional evidence before verification decisions"
        />
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {pendingCredentials.map((c) => (
            <li key={c.id} className="space-y-3 px-5 py-4">
              <div>
                <p className="text-sm font-medium">
                  {c.doctors?.profiles?.full_name ?? 'Doctor'} · {c.credential_type.replace('_', ' ')}
                </p>
                <p className="text-xs text-slate-400">
                  License {c.doctors?.license_no ?? '—'} ·{' '}
                  {c.document_number ? `Document ${c.document_number} · ` : ''}
                  Submitted {formatDateTime(c.created_at)}
                </p>
                {c.expires_at && <p className="text-xs text-slate-400">Expires {c.expires_at}</p>}
                {c.file?.path && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="mt-2"
                    onClick={async () => {
                      const previewWindow = window.open('', '_blank', 'noopener,noreferrer');
                      try {
                        const url = await adminService.openDoctorCredentialEvidence(c.id, c.file ?? undefined);
                        if (previewWindow) {
                          previewWindow.location.href = url;
                        } else {
                          window.open(url, '_blank', 'noopener,noreferrer');
                        }
                      } catch {
                        previewWindow?.close();
                        toast('error', 'Could not open credential evidence');
                      }
                    }}
                  >
                    View evidence
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="success"
                  loading={reviewCredential.isPending}
                  onClick={() =>
                    reviewCredential.mutate({ id: c.id, status: 'accepted' })
                  }
                >
                  Accept evidence
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={reviewCredential.isPending}
                  onClick={() =>
                    reviewCredential.mutate({
                      id: c.id,
                      status: 'rejected',
                      notes: 'Evidence was not accepted. Please submit clearer or corrected documentation.',
                    })
                  }
                >
                  Reject evidence
                </Button>
              </div>
            </li>
          ))}
          {pendingCredentials.length === 0 && (
            <li className="p-5">
              <EmptyState title="No credential reviews pending" />
            </li>
          )}
        </ul>
      </Card>

      <Card>
        <CardHeader title="Doctor verification queue" subtitle="License review required before platform access" />
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {isLoading && (
            <li className="p-5">
              <Skeleton className="h-12 w-full" />
            </li>
          )}
          {pending.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 px-5 py-4">
              <div>
                <p className="text-sm font-medium">
                  {d.specialty} · {d.experience_years}y
                </p>
                <p className="text-xs text-slate-400">
                  License {d.license_no} · {d.qualifications.join(', ')}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="success"
                  loading={verify.isPending}
                  onClick={() =>
                    verify.mutate({ id: d.id, approve: true }, { onError: (e) => toast('error', e.message) })
                  }
                >
                  Verify
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={verify.isPending}
                  onClick={() =>
                    verify.mutate({ id: d.id, approve: false }, { onError: (e) => toast('error', e.message) })
                  }
                >
                  Reject
                </Button>
              </div>
            </li>
          ))}
          {!isLoading && pending.length === 0 && (
            <li className="p-5">
              <EmptyState title="Queue is clear" />
            </li>
          )}
        </ul>
      </Card>
    </div>
  );
}
