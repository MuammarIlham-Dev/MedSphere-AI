import { useId, useMemo, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { EmptyState, Skeleton } from '@/components/ui/KpiCard';
import { IoReceiptOutline, IoPrintOutline, IoCardOutline, IoShieldCheckmarkOutline } from 'react-icons/io5';
import {
  useBillingSummary,
  useRecordCarePayment,
  useSubmitInsuranceClaim,
} from '@/hooks/queries/useEhrQueries';
import { formatDateTime } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import type { InsuranceClaim, PaymentTransaction } from '@/types';

type RefType = PaymentTransaction['reference_type'];

interface ActionTarget {
  referenceType: RefType;
  referenceId: string;
  label: string;
  amount: number;
}

export function BillingSummaryPanel() {
  const { t } = useI18n();
  const { data: billing, isLoading } = useBillingSummary();
  const recordPayment = useRecordCarePayment();
  const submitClaim = useSubmitInsuranceClaim();

  const [payTarget, setPayTarget] = useState<ActionTarget | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentTransaction['payment_method']>('clinic_cash');
  const [claimTarget, setClaimTarget] = useState<ActionTarget | null>(null);
  const [claimNotes, setClaimNotes] = useState('');
  const claimNotesId = useId();

  const appts = billing?.appointments ?? [];
  const labs = billing?.lab_orders ?? [];
  const pharmacyShares = billing?.pharmacy_shares ?? [];
  const admissions = billing?.admissions ?? [];
  const payments = useMemo(() => billing?.payments ?? [], [billing?.payments]);
  const claims = useMemo(() => billing?.claims ?? [], [billing?.claims]);

  const totalAppts = appts.reduce((sum, a) => sum + Number(a.amount || 0), 0);
  const totalLabs = labs.reduce((sum, l) => sum + Number(l.amount || 0), 0);
  const totalPharmacy = pharmacyShares.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const totalAdmissions = admissions.reduce((sum, adm) => sum + Number(adm.amount || 0), 0);
  const grandTotal = totalAppts + totalLabs + totalPharmacy + totalAdmissions;
  const totalPaid = payments
    .filter((p) => p.status === 'paid')
    .reduce((sum, p) => sum + Number(p.amount_bdt || 0), 0);

  const settlementByRef = useMemo(() => {
    const map = new Map<string, PaymentTransaction>();
    for (const p of payments) {
      if (p.status === 'paid' || p.status === 'pending_verification') {
        const key = `${p.reference_type}:${p.reference_id}`;
        const existing = map.get(key);
        if (!existing || p.status === 'paid') {
          map.set(key, p);
        }
      }
    }
    return map;
  }, [payments]);

  const claimByRef = useMemo(() => {
    const map = new Map<string, InsuranceClaim>();
    for (const c of claims) {
      map.set(`${c.reference_type}:${c.reference_id}`, c);
    }
    return map;
  }, [claims]);

  const hasAnyItems =
    appts.length > 0 ||
    labs.length > 0 ||
    pharmacyShares.length > 0 ||
    admissions.length > 0;

  const renderLedgerActions = (referenceType: RefType, referenceId: string, label: string, amount: number) => {
    const key = `${referenceType}:${referenceId}`;
    const settlementTx = settlementByRef.get(key);
    const activeClaim = claimByRef.get(key);

    return (
      <div className="flex flex-wrap items-center gap-2">
        {settlementTx?.status === 'paid' ? (
          <Badge tone="success">Paid · {settlementTx.invoice_number}</Badge>
        ) : settlementTx?.status === 'pending_verification' ? (
          <Badge tone="warning">Pending Verification · {settlementTx.invoice_number}</Badge>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setPaymentMethod('clinic_cash');
              setPayTarget({ referenceType, referenceId, label, amount });
            }}
          >
            <IoCardOutline className="h-3.5 w-3.5" /> Settle / Record Clinic Payment
          </Button>
        )}
        {activeClaim ? (
          <Badge tone={activeClaim.status === 'approved' ? 'success' : activeClaim.status === 'declined' ? 'danger' : 'info'}>
            Claim: {activeClaim.status}
          </Badge>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setClaimNotes('');
              setClaimTarget({ referenceType, referenceId, label, amount });
            }}
          >
            <IoShieldCheckmarkOutline className="h-3.5 w-3.5" /> Submit Insurance Claim
          </Button>
        )}
      </div>
    );
  };

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-white/5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-100 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400">
            <IoReceiptOutline className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">{t('records.careLedgerTitle')}</h2>
            <p className="text-xs text-slate-500">
              Server-verified consultations, diagnostics, pharmacy fulfillments, inpatient stays, settlements, and insurance claims
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="brand">Billed: ৳{grandTotal.toFixed(2)}</Badge>
          <Badge tone="success">Paid: ৳{totalPaid.toFixed(2)}</Badge>
          <Button type="button" size="sm" variant="secondary" onClick={() => window.print()}>
            <IoPrintOutline className="h-4 w-4" /> Print Summary
          </Button>
        </div>
      </div>

      <div className="mt-4 space-y-3">
        {isLoading && <Skeleton className="h-16 w-full" />}
        {!isLoading && !hasAnyItems && (
          <EmptyState
            title="No billed visits or care charges"
            hint="Consultation, diagnostic, pharmacy, and inpatient charges appear here once recorded."
          />
        )}

        {/* 1. Consultations */}
        {appts.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3 text-sm dark:border-white/10">
            <div>
              <p className="font-medium text-slate-900 dark:text-white">
                Dr. {a.doctor_name} · <span className="text-slate-500">{a.specialty}</span>
              </p>
              <p className="text-xs text-slate-400">
                {formatDateTime(a.scheduled_at)} · {a.type}{a.hospital_name ? ` · ${a.hospital_name}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">{a.status}</Badge>
              <span className="font-semibold">৳{Number(a.amount || 0).toFixed(2)}</span>
              {renderLedgerActions('appointment', a.id, `Dr. ${a.doctor_name} (${a.specialty})`, Number(a.amount || 0))}
            </div>
          </div>
        ))}

        {/* 2. Lab Orders */}
        {labs.map((l) => (
          <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3 text-sm dark:border-white/10">
            <div>
              <p className="font-medium text-slate-900 dark:text-white">{l.lab_name} (Diagnostic Order)</p>
              <p className="text-xs text-slate-400">
                {formatDateTime(l.booked_at)} · {l.tests.length ? l.tests.join(', ') : 'Lab tests'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">{l.status}</Badge>
              <span className="font-semibold">৳{Number(l.amount || 0).toFixed(2)}</span>
              {renderLedgerActions('lab_order', l.id, `${l.lab_name} Diagnostic Order`, Number(l.amount || 0))}
            </div>
          </div>
        ))}

        {/* 3. Fulfilled Pharmacy Shares */}
        {pharmacyShares.map((ph) => (
          <div key={ph.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3 text-sm dark:border-white/10">
            <div>
              <p className="font-medium text-slate-900 dark:text-white">
                {ph.pharmacy_name} (Pharmacy Dispense{ph.is_partial ? ' · Partial' : ''})
              </p>
              <p className="text-xs text-slate-400">
                {formatDateTime(ph.updated_at)}{ph.receipt_code ? ` · Receipt ${ph.receipt_code}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={ph.is_partial ? 'warning' : 'success'}>{ph.is_partial ? 'Partial' : 'Fulfilled'}</Badge>
              <span className="font-semibold">৳{Number(ph.amount || 0).toFixed(2)}</span>
              {renderLedgerActions('pharmacy_share', ph.id, `${ph.pharmacy_name} Pharmacy Receipt`, Number(ph.amount || 0))}
            </div>
          </div>
        ))}

        {/* 4. Inpatient Admissions */}
        {admissions.map((adm) => (
          <div key={adm.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3 text-sm dark:border-white/10">
            <div>
              <p className="font-medium text-slate-900 dark:text-white">
                {adm.hospital_name} (Inpatient Stay)
              </p>
              <p className="text-xs text-slate-400">
                Admitted {formatDateTime(adm.admitted_at)}
                {adm.discharged_at ? ` · Discharged ${formatDateTime(adm.discharged_at)}` : ''}
                {adm.admission_reason ? ` · ${adm.admission_reason}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">{adm.status}</Badge>
              <span className="font-semibold">৳{Number(adm.amount || 0).toFixed(2)}</span>
              {renderLedgerActions('admission', adm.id, `${adm.hospital_name} Inpatient Stay`, Number(adm.amount || 0))}
            </div>
          </div>
        ))}
      </div>

      {/* Payment Transactions Ledger */}
      {payments.length > 0 && (
        <div className="mt-6 border-t border-slate-100 pt-4 dark:border-white/5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-2.5">Payment Invoices &amp; Settlements</h3>
          <div className="space-y-2">
            {payments.map((pt) => (
              <div key={pt.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs dark:bg-white/5">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono font-bold text-slate-800 dark:text-slate-100">{pt.invoice_number}</code>
                  <span className="capitalize text-slate-500">{pt.reference_type.replace('_', ' ')}</span>
                  <span className="text-slate-400">· {pt.payment_method.replace(/_/g, ' ')}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-slate-400">{formatDateTime(pt.paid_at)}</span>
                  <Badge tone={pt.status === 'paid' ? 'success' : 'warning'}>{pt.status}</Badge>
                  <span className="font-semibold text-slate-900 dark:text-white">৳{Number(pt.amount_bdt || 0).toFixed(2)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Active Insurance Claims */}
      {claims.length > 0 && (
        <div className="mt-6 border-t border-slate-100 pt-4 dark:border-white/5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-2.5">Insurance Claims</h3>
          <div className="space-y-2">
            {claims.map((cl) => (
              <div key={cl.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs dark:bg-white/5">
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {cl.policy_provider} · Policy {cl.policy_no}
                  </p>
                  <p className="text-slate-500">
                    {cl.reference_type.replace('_', ' ')} · Submitted {formatDateTime(cl.created_at)}
                    {cl.notes ? ` · ${cl.notes}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-medium">Claimed ৳{Number(cl.claimed_amount_bdt || 0).toFixed(2)}</span>
                  {Number(cl.approved_amount_bdt) > 0 && (
                    <span className="text-emerald-600 font-semibold">Approved ৳{Number(cl.approved_amount_bdt).toFixed(2)}</span>
                  )}
                  <Badge tone={cl.status === 'approved' ? 'success' : cl.status === 'declined' ? 'danger' : 'info'}>
                    {cl.status}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Clinic / Sandbox Settlement Modal */}
      <Modal
        open={!!payTarget}
        onClose={() => setPayTarget(null)}
        title="Clinic / Sandbox Settlement"
      >
        {payTarget && (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              Citizen settlements are logged as pending verification until confirmed by facility/admin staff (unless sandbox mode is explicitly enabled by platform administration).
            </div>
            <div className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-white/5">
              <p className="font-medium text-slate-900 dark:text-white">{payTarget.label}</p>
              <p className="mt-1 text-lg font-bold text-brand-700 dark:text-brand-300">৳{payTarget.amount.toFixed(2)}</p>
            </div>
            <Select
              label="Settlement Method"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentTransaction['payment_method'])}
            >
              <option value="clinic_cash">Clinic Cash Counter</option>
              <option value="card_sandbox">Card Terminal (Sandbox)</option>
              <option value="mobile_wallet_sandbox">Mobile Wallet (Sandbox)</option>
              <option value="insurance_covered">Insurance Direct Covered</option>
            </Select>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setPayTarget(null)}>Cancel</Button>
              <Button
                type="button"
                loading={recordPayment.isPending}
                onClick={() => {
                  recordPayment.mutate(
                    {
                      referenceType: payTarget.referenceType,
                      referenceId: payTarget.referenceId,
                      paymentMethod,
                    },
                    { onSuccess: () => setPayTarget(null) },
                  );
                }}
              >
                Confirm Settlement (৳{payTarget.amount.toFixed(2)})
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Submit Insurance Claim Modal */}
      <Modal
        open={!!claimTarget}
        onClose={() => setClaimTarget(null)}
        title="Submit Insurance Claim"
      >
        {claimTarget && (
          <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-white/5">
              <p className="font-medium text-slate-900 dark:text-white">{claimTarget.label}</p>
              <p className="mt-1 text-xs text-slate-500">
                Uses your saved policy provider and policy ID from Profile Settings. Claimed amount:{' '}
                <strong className="text-slate-900 dark:text-white">৳{claimTarget.amount.toFixed(2)}</strong>
              </p>
            </div>
            <div>
              <label htmlFor={claimNotesId} className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Claim Notes / Diagnosis Context (Optional)
              </label>
              <textarea
                id={claimNotesId}
                rows={3}
                value={claimNotes}
                onChange={(e) => setClaimNotes(e.target.value)}
                placeholder="Optional note for insurer review..."
                className="w-full rounded-xl border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setClaimTarget(null)}>Cancel</Button>
              <Button
                type="button"
                loading={submitClaim.isPending}
                onClick={() => {
                  submitClaim.mutate(
                    {
                      referenceType: claimTarget.referenceType,
                      referenceId: claimTarget.referenceId,
                      notes: claimNotes,
                    },
                    { onSuccess: () => setClaimTarget(null) },
                  );
                }}
              >
                Submit Claim
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </Card>
  );
}
