import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Skeleton, EmptyState } from '@/components/ui/KpiCard';
import { formatDateTime } from '@/lib/utils';
import {
  useAdjudicateInsuranceClaim,
  useExecuteGdprErasure,
  usePendingGovernance,
  useVerifyCarePayment,
} from '@/hooks/queries/useAdminQueries';
import { useUiStore } from '@/stores/uiStore';
import type { PendingGdprErasureRequest } from '@/services/admin.service';

export function AdminGovernanceTab() {
  const toast = useUiStore((s) => s.toast);
  const { data, isLoading } = usePendingGovernance();
  const verifyPayment = useVerifyCarePayment();
  const adjudicateClaim = useAdjudicateInsuranceClaim();
  const executeErasure = useExecuteGdprErasure();

  const [approvedAmounts, setApprovedAmounts] = useState<Record<string, string>>({});
  const [claimNotes, setClaimNotes] = useState<Record<string, string>>({});
  const [erasureTarget, setErasureTarget] = useState<PendingGdprErasureRequest | null>(null);
  const [erasureNote, setErasureNote] = useState('');

  const payments = data?.pending_payments ?? [];
  const claims = data?.pending_claims ?? [];
  const erasures = data?.erasure_requests ?? [];

  if (isLoading) {
    return (
      <div className="mt-6 space-y-4">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Pending Clinic Cash & Insurance Payment Verification */}
        <Card>
          <CardHeader
            title="Pending clinic payment verification"
            subtitle="Confirm offline clinic cash counters or direct insurance settlements before marking invoices paid"
            action={<Badge tone={payments.length > 0 ? 'warning' : 'success'}>{payments.length} pending</Badge>}
          />
          {payments.length === 0 ? (
            <div className="p-5">
              <EmptyState title="No pending payment verifications" />
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {payments.map((pt) => (
                <li key={pt.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono font-bold text-slate-900 dark:text-white">{pt.invoice_number}</code>
                      <Badge tone="warning">{pt.payment_method.replace(/_/g, ' ')}</Badge>
                    </div>
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                      {pt.patient_name} · <span className="font-mono text-slate-500">{pt.digital_health_id}</span>
                    </p>
                    <p className="text-slate-400">
                      {pt.reference_type.replace('_', ' ')} · ৳{Number(pt.amount_bdt).toFixed(2)} · {formatDateTime(pt.created_at)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="success"
                      loading={verifyPayment.isPending}
                      onClick={() => verifyPayment.mutate({ paymentId: pt.id, approve: true })}
                    >
                      Verify paid
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={verifyPayment.isPending}
                      onClick={() => verifyPayment.mutate({ paymentId: pt.id, approve: false })}
                    >
                      Decline
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* GDPR Erasure Execution Queue */}
        <Card>
          <CardHeader
            title="GDPR erasure execution queue"
            subtitle="Anonymize personal identifiers across profiles, patient profiles, and dependents while preserving clinical audit trails"
            action={<Badge tone={erasures.length > 0 ? 'danger' : 'success'}>{erasures.length} open</Badge>}
          />
          {erasures.length === 0 ? (
            <div className="p-5">
              <EmptyState title="No open GDPR erasure requests" />
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {erasures.map((req) => (
                <li key={req.profile_id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{req.full_name}</p>
                      <Badge tone="neutral">{req.role.replace(/_/g, ' ')}</Badge>
                    </div>
                    <p className="font-mono text-slate-500">{req.digital_health_id}</p>
                    {req.reason && <p className="text-slate-600 dark:text-slate-300">Reason: {req.reason}</p>}
                    <p className="text-slate-400">Requested {formatDateTime(req.requested_at)}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      setErasureNote('');
                      setErasureTarget(req);
                    }}
                  >
                    Review &amp; erase
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Insurance Claims Adjudication */}
      <Card>
        <CardHeader
          title="Insurance claims adjudication"
          subtitle="Review submitted citizen insurance claims, set approved coverage amounts, and notify policyholders"
          action={<Badge tone={claims.length > 0 ? 'info' : 'success'}>{claims.length} open</Badge>}
        />
        {claims.length === 0 ? (
          <div className="p-5">
            <EmptyState title="No insurance claims awaiting adjudication" />
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {claims.map((cl) => {
              const amountDraft = approvedAmounts[cl.id] ?? String(cl.claimed_amount_bdt);
              const noteDraft = claimNotes[cl.id] ?? '';
              return (
                <li key={cl.id} className="space-y-3 px-5 py-4">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          {cl.policy_provider} · Policy {cl.policy_no}
                        </p>
                        <Badge tone="info">{cl.status.replace('_', ' ')}</Badge>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">
                        {cl.patient_name} (<span className="font-mono">{cl.digital_health_id}</span>) ·{' '}
                        {cl.reference_type.replace('_', ' ')} · Claimed <strong>৳{Number(cl.claimed_amount_bdt).toFixed(2)}</strong>
                      </p>
                      {cl.notes && <p className="text-slate-500">Patient note: {cl.notes}</p>}
                      <p className="text-slate-400">Submitted {formatDateTime(cl.created_at)}</p>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2 lg:w-[28rem]">
                      <Input
                        label="Approved amount (BDT)"
                        type="number"
                        min="0"
                        max={cl.claimed_amount_bdt}
                        step="0.01"
                        value={amountDraft}
                        onChange={(e) => setApprovedAmounts((prev) => ({ ...prev, [cl.id]: e.target.value }))}
                      />
                      <Input
                        label="Adjudication note"
                        placeholder="Coverage decision note..."
                        value={noteDraft}
                        onChange={(e) => setClaimNotes((prev) => ({ ...prev, [cl.id]: e.target.value }))}
                      />
                      <div className="flex flex-wrap gap-2 sm:col-span-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={adjudicateClaim.isPending}
                          onClick={() =>
                            adjudicateClaim.mutate({
                              claimId: cl.id,
                              status: 'in_review',
                              approvedAmountBdt: 0,
                              notes: noteDraft,
                            })
                          }
                        >
                          Mark in review
                        </Button>
                        <Button
                          size="sm"
                          variant="success"
                          loading={adjudicateClaim.isPending}
                          onClick={() => {
                            const parsed = Number(amountDraft);
                            if (amountDraft.trim() === '' || !Number.isFinite(parsed) || parsed <= 0) {
                              toast('error', 'Enter an approved amount greater than 0');
                              return;
                            }
                            adjudicateClaim.mutate({
                              claimId: cl.id,
                              status: 'approved',
                              approvedAmountBdt: parsed,
                              notes: noteDraft,
                            });
                          }}
                        >
                          Approve claim
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          loading={adjudicateClaim.isPending}
                          onClick={() =>
                            adjudicateClaim.mutate({
                              claimId: cl.id,
                              status: 'declined',
                              approvedAmountBdt: 0,
                              notes: noteDraft,
                            })
                          }
                        >
                          Decline
                        </Button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Modal
        open={!!erasureTarget}
        onClose={() => setErasureTarget(null)}
        title="Confirm GDPR Account Erasure"
      >
        {erasureTarget && (
          <div className="space-y-4">
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
              This action permanently anonymizes PII (name, phone, DOB, address, emergency contacts, insurance, and dependents) for{' '}
              <strong>{erasureTarget.full_name}</strong> ({erasureTarget.digital_health_id}) and logs a compliance audit record.
            </div>
            <Input
              label="Compliance officer note (optional)"
              placeholder="Ticket reference or verification summary"
              value={erasureNote}
              onChange={(e) => setErasureNote(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setErasureTarget(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={executeErasure.isPending}
                onClick={() => {
                  executeErasure.mutate(
                    { profileId: erasureTarget.profile_id, notes: erasureNote },
                    { onSuccess: () => setErasureTarget(null) },
                  );
                }}
              >
                Execute Erasure
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
