import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  useCancelPrescriptionShare,
  useMyPrescriptionShares,
  useMyPrescriptions,
  useMyRefillRequests,
  usePharmacyStockForPrescription,
  useRequestPrescriptionRefill,
  useSharePrescription,
  useVerifiedPharmacies,
} from '@/hooks/queries/useEhrQueries';
import { Share2, ShieldCheck, RefreshCw, Truck, Printer, Receipt, ArrowLeftRight } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { openPrintablePrescriptionWindow } from '@/lib/clinicalSafety';
import { formatDateTime } from '@/lib/utils';
import type { PrescriptionSubstitution } from '@/types';

interface PrescriptionShareRow {
  id: string;
  prescription_id: string;
  pharmacy_id: string;
  status: string;
  delivery_requested?: boolean;
  fulfillment_notes?: string | null;
  is_partial?: boolean;
  dispensed_total?: number;
  receipt_code?: string | null;
  pharmacy?: { id?: string; name?: string | null; city?: string | null; delivery_enabled?: boolean } | null;
}

interface PatientSubstitutionDetail extends PrescriptionSubstitution {
  suggested_medicine?: { name?: string | null; generic_name?: string | null } | null;
  pharmacy?: { name?: string | null } | null;
}

function PharmacyPickerRow({
  prescriptionId,
  activeSharePharmacyIds,
  onShare,
  busy,
}: {
  prescriptionId: string;
  activeSharePharmacyIds: Set<string>;
  onShare: (pharmacyId: string, deliveryRequested: boolean) => void;
  busy: boolean;
}) {
  const { data: fallbackPharmacies } = useVerifiedPharmacies();
  const { data: stockPharmacies } = usePharmacyStockForPrescription(prescriptionId);
  const [selectedPharmacy, setSelectedPharmacy] = useState('');
  const [deliveryRequested, setDeliveryRequested] = useState(false);

  const options = useMemo(() => {
    const base = stockPharmacies?.length
      ? stockPharmacies.map((s) => ({
          id: s.pharmacy_id,
          label: `${s.name}${s.city ? ' · ' + s.city : ''} · ${s.matched_items}/${s.total_items} stocked${s.estimated_total > 0 ? ` (~৳${s.estimated_total})` : ''}${s.delivery_enabled ? ' · Delivery' : ''}`,
          deliveryEnabled: s.delivery_enabled,
        }))
      : (fallbackPharmacies ?? []).map((ph) => ({
          id: ph.id,
          label: `${ph.name}${ph.city ? ' · ' + ph.city : ''}`,
          deliveryEnabled: false,
        }));
    return base.filter((opt) => !activeSharePharmacyIds.has(opt.id));
  }, [activeSharePharmacyIds, fallbackPharmacies, stockPharmacies]);

  const currentOpt = options.find((o) => o.id === selectedPharmacy);

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-col sm:flex-row gap-2">
        <select
          value={selectedPharmacy}
          onChange={(e) => {
            setSelectedPharmacy(e.target.value);
            setDeliveryRequested(false);
          }}
          className="flex-1 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-surface-dark-muted p-2 text-sm"
        >
          <option value="">Select verified pharmacy</option>
          {options.map((opt) => (
            <option key={opt.id} value={opt.id}>{opt.label}</option>
          ))}
        </select>
        <Button
          size="sm"
          disabled={!selectedPharmacy || busy}
          onClick={() => {
            if (!selectedPharmacy) return;
            onShare(selectedPharmacy, deliveryRequested);
            setSelectedPharmacy('');
            setDeliveryRequested(false);
          }}
        >
          Share
        </Button>
      </div>
      {currentOpt?.deliveryEnabled && (
        <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={deliveryRequested}
            onChange={(e) => setDeliveryRequested(e.target.checked)}
          />
          <Truck className="h-3.5 w-3.5 text-brand-600" /> Request home delivery from pharmacy
        </label>
      )}
    </div>
  );
}

export function PrescriptionSharingPanel() {
  const profile = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const { data: prescriptions, isLoading } = useMyPrescriptions();
  const { data: shares } = useMyPrescriptionShares();
  const { data: refills } = useMyRefillRequests();
  const requestRefill = useRequestPrescriptionRefill();
  const share = useSharePrescription();
  const cancel = useCancelPrescriptionShare();
  const [refillNotes, setRefillNotes] = useState<Record<string, string>>({});

  const { data: fulfilledReceipts } = useQuery({
    queryKey: ['my-pharmacy-receipts', profile?.id],
    queryFn: async () => {
      if (!profile?.id) return [];
      const rows = await unwrap<Array<PrescriptionShareRow & {
        pharmacy: PrescriptionShareRow['pharmacy'] | Array<PrescriptionShareRow['pharmacy']>;
      }>>(
        supabase
          .from('prescription_pharmacy_shares')
          .select('id, prescription_id, pharmacy_id, status, is_partial, dispensed_total, receipt_code, updated_at, pharmacy:pharmacy_id(id, name)')
          .eq('patient_id', profile.id)
          .eq('status', 'fulfilled')
          .order('updated_at', { ascending: false })
          .limit(50),
      );
      return rows.map((row) => ({
        ...row,
        pharmacy: Array.isArray(row.pharmacy) ? (row.pharmacy[0] ?? null) : row.pharmacy,
      }));
    },
    enabled: !!profile?.id,
  });

  const { data: substitutions } = useQuery({
    queryKey: ['my-prescription-substitutions', profile?.id],
    queryFn: async () => {
      if (!profile?.id) return [];
      const rows = await unwrap<Array<PatientSubstitutionDetail & {
        suggested_medicine: PatientSubstitutionDetail['suggested_medicine'] | Array<PatientSubstitutionDetail['suggested_medicine']>;
        pharmacy: PatientSubstitutionDetail['pharmacy'] | Array<PatientSubstitutionDetail['pharmacy']>;
      }>>(
        supabase
          .from('prescription_substitutions')
          .select('*, suggested_medicine:suggested_medicine_id(name, generic_name), pharmacy:pharmacy_id(name)')
          .eq('patient_id', profile.id)
          .order('created_at', { ascending: false })
          .limit(50),
      );
      return rows.map((row) => ({
        ...row,
        suggested_medicine: Array.isArray(row.suggested_medicine)
          ? (row.suggested_medicine[0] ?? null)
          : row.suggested_medicine,
        pharmacy: Array.isArray(row.pharmacy) ? (row.pharmacy[0] ?? null) : row.pharmacy,
      }));
    },
    enabled: !!profile?.id,
  });

  const byPrescription = useMemo(() => {
    const map = new Map<string, PrescriptionShareRow[]>();
    for (const item of (shares ?? []) as PrescriptionShareRow[]) {
      map.set(item.prescription_id, [...(map.get(item.prescription_id) ?? []), item]);
    }
    return map;
  }, [shares]);

  const receiptsByPrescription = useMemo(() => {
    const map = new Map<string, PrescriptionShareRow[]>();
    for (const r of fulfilledReceipts ?? []) {
      map.set(r.prescription_id, [...(map.get(r.prescription_id) ?? []), r]);
    }
    return map;
  }, [fulfilledReceipts]);

  const subsByPrescription = useMemo(() => {
    const map = new Map<string, PatientSubstitutionDetail[]>();
    for (const s of substitutions ?? []) {
      map.set(s.prescription_id, [...(map.get(s.prescription_id) ?? []), s]);
    }
    return map;
  }, [substitutions]);

  const refillByRx = useMemo(
    () => new Map((refills ?? []).map((r) => [r.prescription_id, r])),
    [refills],
  );

  return (
    <Card className="p-5">
      <div className="border-b border-slate-100 dark:border-white/5 pb-4">
        <div className="flex items-center gap-3">
          <Share2 className="w-5 h-5 text-brand-500" />
          <h2 className="text-lg font-semibold">Prescription Sharing &amp; Refills</h2>
        </div>
        <p className="text-sm text-slate-500 mt-1">
          Compare live pharmacy inventory &amp; delivery options, explicitly share a prescription, print verified Rx QR slips, or request a clinician refill.
        </p>
      </div>
      <div className="mt-4 space-y-4">
        {isLoading && <div className="text-sm text-slate-500">Loading prescriptions...</div>}
        {!isLoading && !prescriptions?.length && <div className="text-sm text-slate-500">No clinician-issued prescriptions available.</div>}
        {prescriptions?.map((p) => {
          const active = (byPrescription.get(p.id) ?? []).filter((x) => ['shared', 'accepted', 'ready'].includes(x.status));
          const receipts = receiptsByPrescription.get(p.id) ?? [];
          const latestReceipt = receipts[0];
          const rxSubs = subsByPrescription.get(p.id) ?? [];
          const activeIds = new Set(active.map((x) => x.pharmacy_id));
          const canShare = p.status === 'active' || p.status === 'pending';
          const refill = refillByRx.get(p.id);
          return (
            <div key={p.id} className="rounded-xl border border-slate-200 dark:border-white/10 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium">Dr. {p.doctor?.full_name ?? 'Clinician'}</p>
                  <p className="text-xs text-slate-500">{p.doctor?.specialty ?? 'Medical care'}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={p.status === 'active' ? 'success' : 'neutral'}>{p.status}</Badge>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const ok = openPrintablePrescriptionWindow({
                        rxId: p.id,
                        patientName: profile?.full_name ?? 'MedSphere Citizen',
                        patientDhi: profile?.digital_health_id ?? null,
                        doctorName: p.doctor?.full_name ?? null,
                        doctorSpecialty: p.doctor?.specialty ?? null,
                        issuedAt: formatDateTime(p.created_at),
                        status: p.status,
                        notes: p.notes,
                        receiptCode: latestReceipt?.receipt_code ?? null,
                        dispensedTotal: latestReceipt?.dispensed_total ?? null,
                        isPartial: latestReceipt?.is_partial,
                        items: (p.items ?? []).map((item) => ({
                          name: item.medicine?.name ?? 'Medicine',
                          dosage: item.dosage,
                          frequency: item.frequency,
                          durationDays: item.duration_days,
                          instructions: item.instructions,
                        })),
                      });
                      if (!ok) toast('error', 'Allow popups to open printable prescription');
                    }}
                  >
                    <Printer className="mr-1 h-3.5 w-3.5" /> Print / QR Rx
                  </Button>
                  {refill && (
                    <Badge tone={refill.status === 'approved' ? 'success' : refill.status === 'declined' ? 'danger' : 'warning'}>
                      Refill: {refill.status}
                    </Badge>
                  )}
                </div>
              </div>

              {(!refill || refill.status !== 'requested') && (
                <div className="mt-3 flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    aria-label="Optional refill note"
                    value={refillNotes[p.id] ?? ''}
                    onChange={(e) => setRefillNotes((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    placeholder="Optional refill note for clinician (e.g. traveling, 3 tablets left)"
                    className="flex-1 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-surface-dark-muted px-3 py-1.5 text-xs"
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={requestRefill.isPending}
                    onClick={() => {
                      const note = refillNotes[p.id]?.trim();
                      requestRefill.mutate(
                        { prescriptionId: p.id, note: note || undefined },
                        {
                          onSuccess: () => setRefillNotes((prev) => ({ ...prev, [p.id]: '' })),
                        },
                      );
                    }}
                  >
                    <RefreshCw className="mr-1 h-3.5 w-3.5" /> Request Refill
                  </Button>
                </div>
              )}

              {canShare && (
                <PharmacyPickerRow
                  prescriptionId={p.id}
                  activeSharePharmacyIds={activeIds}
                  busy={share.isPending}
                  onShare={(pharmacyId, deliveryRequested) =>
                    share.mutate({ prescriptionId: p.id, pharmacyId, deliveryRequested })
                  }
                />
              )}

              {active.map((s) => (
                <div key={s.id} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-white/5 p-3 text-sm">
                  <div>
                    <span className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-500" />
                      {s.pharmacy?.name ?? 'Pharmacy'} · <span className="capitalize font-medium">{s.status}</span>
                      {s.delivery_requested && <Badge tone="info">Delivery</Badge>}
                    </span>
                    {s.fulfillment_notes && <p className="mt-1 text-xs text-slate-500">{s.fulfillment_notes}</p>}
                  </div>
                  <button type="button" onClick={() => cancel.mutate(s.id)} disabled={cancel.isPending} className="text-rose-600 font-medium">
                    Revoke
                  </button>
                </div>
              ))}

              {receipts.map((rec) => (
                <div key={rec.id} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/50 dark:bg-emerald-950/20 p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <Receipt className="w-4 h-4 text-emerald-600" />
                    <span className="font-medium">{rec.pharmacy?.name ?? 'Pharmacy'}</span>
                    {rec.receipt_code && <Badge tone="success">{rec.receipt_code}</Badge>}
                    {rec.is_partial && <Badge tone="warning">Partial Dispense</Badge>}
                  </div>
                  {rec.dispensed_total != null && Number(rec.dispensed_total) > 0 && (
                    <span className="font-semibold text-emerald-800 dark:text-emerald-200">
                      Dispensed Total: ৳{Number(rec.dispensed_total).toFixed(2)}
                    </span>
                  )}
                </div>
              ))}

              {rxSubs.map((sub) => (
                <div key={sub.id} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/60 dark:border-amber-900/50 dark:bg-amber-950/20 p-3 text-xs">
                  <div>
                    <span className="flex flex-wrap items-center gap-1.5 font-medium">
                      <ArrowLeftRight className="w-3.5 h-3.5 text-amber-600" />
                      Substitution ({sub.pharmacy?.name ?? 'Pharmacy'}):{' '}
                      <strong>{sub.suggested_medicine?.name ?? 'Alternative'}</strong>
                    </span>
                    <p className="text-slate-500 mt-0.5">{sub.reason}{sub.doctor_note ? ` · Doctor: ${sub.doctor_note}` : ''}</p>
                  </div>
                  <Badge tone={sub.status === 'approved' ? 'success' : sub.status === 'declined' ? 'danger' : 'warning'}>
                    {sub.status}
                  </Badge>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
