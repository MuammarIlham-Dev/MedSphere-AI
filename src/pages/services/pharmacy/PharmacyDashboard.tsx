import { useMemo, useState } from 'react';
import { PageTransition } from '@/components/transitions/PageTransition';
import { PageHeader, KpiCard, EmptyState, Skeleton } from '@/components/ui/KpiCard';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import {
  IoMedicalOutline,
  IoCheckmarkCircleOutline,
  IoDocumentTextOutline,
  IoCubeOutline,
  IoWarningOutline,
  IoSwapHorizontalOutline,
  IoPrintOutline,
  IoCallOutline,
  IoLocationOutline,
} from 'react-icons/io5';
import { useAuthStore } from '@/stores/authStore';
import { FacilityOnboardingCard } from '@/components/facility/FacilityOnboardingCard';
import {
  usePharmacyPrescriptions,
  useFulfillPrescription,
  useUpdatePrescriptionShareStage,
  usePharmacyInventory,
  useSearchMedicinesCatalog,
  useSetPharmacyInventory,
  usePharmacySubstitutions,
  useRequestPrescriptionSubstitution,
} from '@/hooks/queries/usePharmacyQueries';
import { evaluatePrescriptionSafety, openPrintablePrescriptionWindow } from '@/lib/clinicalSafety';
import { formatDateTime } from '@/lib/utils';
import { useUiStore } from '@/stores/uiStore';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

function isBatchExpired(expiresAt?: string | null): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  if (Number.isNaN(parsed)) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return parsed < today.getTime();
}

function isBatchExpiringSoon(expiresAt?: string | null): boolean {
  if (!expiresAt || isBatchExpired(expiresAt)) return false;
  const parsed = Date.parse(expiresAt);
  if (Number.isNaN(parsed)) return false;
  const diffDays = (parsed - Date.now()) / (1000 * 60 * 60 * 24);
  return diffDays <= 30;
}

export default function PharmacyDashboard() {
  const profile = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const [medSearch, setMedSearch] = useState('');
  const [selectedMed, setSelectedMed] = useState<{ id: string; name: string } | null>(null);
  const [qtyInput, setQtyInput] = useState('25');
  const [priceInput, setPriceInput] = useState('120');
  const [batchInput, setBatchInput] = useState('');
  const [expiryInput, setExpiryInput] = useState('');

  const [subTarget, setSubTarget] = useState<{
    shareId: string;
    itemId: string;
    originalName: string;
  } | null>(null);
  const [subSearch, setSubSearch] = useState('');
  const [subMed, setSubMed] = useState<{ id: string; name: string } | null>(null);
  const [subReason, setSubReason] = useState('');

  const { data: pharmacy, isLoading: pharmacyLoading } = useQuery({
    queryKey: ['owned-pharmacy', profile?.id],
    queryFn: async () => {
      if (!profile) return null;
      const { data, error } = await supabase
        .from('pharmacies')
        .select('id, name, city, verification, delivery_enabled')
        .eq('owner_id', profile.id)
        .maybeSingle();
      if (error) throw error;
      return data as { id: string; name: string; city: string | null; verification: string; delivery_enabled: boolean } | null;
    },
    enabled: !!profile,
  });

  const { data: prescriptions, isLoading } = usePharmacyPrescriptions(pharmacy?.id);
  const { data: inventory } = usePharmacyInventory(pharmacy?.id);
  const { data: substitutions } = usePharmacySubstitutions(pharmacy?.id);
  const medCatalog = useSearchMedicinesCatalog(medSearch);
  const subCatalog = useSearchMedicinesCatalog(subSearch);
  const updateStage = useUpdatePrescriptionShareStage();
  const fulfill = useFulfillPrescription();
  const saveInventory = useSetPharmacyInventory();
  const requestSubstitution = useRequestPrescriptionSubstitution();

  const incoming = useMemo(
    () => (prescriptions ?? []).filter((p) => ['shared', 'accepted', 'ready'].includes(p.share_status)),
    [prescriptions],
  );
  const fulfilledList = useMemo(
    () => (prescriptions ?? []).filter((p) => p.share_status === 'fulfilled'),
    [prescriptions],
  );
  const fulfilledToday = fulfilledList.filter(
    (p) =>
      new Date(p.share_updated_at).toLocaleDateString('en-US', { timeZone: 'Asia/Dhaka' }) ===
      new Date().toLocaleDateString('en-US', { timeZone: 'Asia/Dhaka' }),
  ).length;

  const subsByItemId = useMemo(() => {
    const map = new Map<string, NonNullable<typeof substitutions>[number]>();
    for (const s of substitutions ?? []) {
      if (!map.has(s.prescription_item_id)) map.set(s.prescription_item_id, s);
    }
    return map;
  }, [substitutions]);

  return (
    <PageTransition>
      <PageHeader
        title={pharmacy?.name ?? 'Pharmacy Fulfillment'}
        subtitle={
          pharmacy
            ? `${pharmacy.city ?? 'National'} · Status: ${pharmacy.verification}${pharmacy.delivery_enabled ? ' · Delivery enabled' : ''}`
            : 'Manage prescriptions explicitly shared with this pharmacy and live stock inventory'
        }
      />

      <div className="grid gap-4 sm:grid-cols-4 mb-6">
        <KpiCard label="Pending Fulfillment" value={incoming.length} icon={<IoDocumentTextOutline className="w-5 h-5" />} />
        <KpiCard
          label="Prescription Items"
          value={incoming.reduce((count, prescription) => count + (prescription.items?.length ?? 0), 0)}
          icon={<IoMedicalOutline className="w-5 h-5 text-warning" />}
        />
        <KpiCard label="Fulfilled Today" value={fulfilledToday} icon={<IoCheckmarkCircleOutline className="w-5 h-5 text-success" />} />
        <KpiCard label="Catalog SKUs Stocked" value={inventory?.length ?? 0} icon={<IoCubeOutline className="w-5 h-5 text-brand-600" />} />
      </div>

      {!pharmacyLoading && (!pharmacy || (pharmacy.verification && pharmacy.verification !== 'verified')) && (
        <div className="mb-6">
          <FacilityOnboardingCard
            kind="pharmacy"
            existingStatus={pharmacy?.verification as 'pending' | 'rejected' | 'suspended' | 'verified' | undefined}
            facilityName={pharmacy?.name}
          />
        </div>
      )}

      <Card className="mb-6">
        <CardHeader title="Incoming Prescriptions" subtitle="Patient-shared prescriptions with clinical allergy CDS, batch expiry, and delivery details" />
        <div className="divide-y divide-slate-100 dark:divide-white/5">
          {(isLoading || pharmacyLoading) && <div className="p-5"><Skeleton className="h-20 w-full" /></div>}
          {!isLoading && !pharmacyLoading && incoming.length === 0 && (
            <div className="p-10">
              <EmptyState title="No shared prescriptions" hint="Patients appear here after explicitly sharing a prescription with this pharmacy." />
            </div>
          )}
          {incoming.map((p) => {
            const safety = evaluatePrescriptionSafety({
              allergies: p.patient_allergies ?? [],
              draftedMeds: (p.items ?? []).map((item) => ({
                name: item.medicine?.name ?? '',
                genericName: item.medicine?.generic_name,
              })),
            });
            const hasStockTelemetry = (p.items ?? []).some((i) => typeof i.stocked_qty === 'number');
            const someOutOfStock = hasStockTelemetry && (p.items ?? []).some((i) => (i.stocked_qty ?? 0) <= 0);
            const allOutOfStock = hasStockTelemetry && (p.items ?? []).length > 0 && (p.items ?? []).every((i) => (i.stocked_qty ?? 0) <= 0);
            const hasExpiredStockedItem = (p.items ?? []).some(
              (i) => (i.stocked_qty ?? 0) > 0 && isBatchExpired(i.expires_at),
            );

            return (
              <div key={p.share_id} className="p-5 flex flex-col gap-4">
                <div className="flex flex-col lg:flex-row gap-4 justify-between lg:items-start">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1.5">
                      <Badge tone={p.share_status === 'ready' ? 'success' : 'warning'}>{p.share_status}</Badge>
                      {p.delivery_requested && <Badge tone="info">Delivery requested</Badge>}
                      {p.patient_name && (
                        <Badge tone="neutral">
                          {p.patient_name} {p.patient_dhi_suffix ? `(${p.patient_dhi_suffix})` : ''}
                        </Badge>
                      )}
                      {safety.alerts.length > 0 && (
                        <Badge tone={safety.hasHighSeverity ? 'danger' : 'warning'}>
                          {safety.alerts.length} Safety Alert{safety.alerts.length === 1 ? '' : 's'}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mb-2">
                      Prescribed on {formatDateTime(p.created_at)} by {p.doctor?.specialty ?? 'Doctor'}
                    </p>

                    {p.delivery_requested && (p.delivery_phone || p.delivery_address) && (
                      <div className="mb-3 flex flex-wrap items-center gap-4 rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-200">
                        {p.delivery_phone && (
                          <a href={`tel:${p.delivery_phone}`} className="inline-flex items-center gap-1 font-semibold hover:underline">
                            <IoCallOutline /> {p.delivery_phone}
                          </a>
                        )}
                        {p.delivery_address && (
                          <span className="inline-flex items-center gap-1">
                            <IoLocationOutline /> {p.delivery_address}
                          </span>
                        )}
                      </div>
                    )}

                    {(p.patient_allergies ?? []).length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {p.patient_allergies!.map((a) => (
                          <Badge key={a} tone="danger">Allergy: {a}</Badge>
                        ))}
                      </div>
                    )}

                    {safety.alerts.length > 0 && (
                      <div className="mb-3 space-y-1.5">
                        {safety.alerts.map((alert) => (
                          <div
                            key={alert.id}
                            className={
                              alert.severity === 'high'
                                ? 'rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100'
                                : 'rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100'
                            }
                          >
                            <span className="inline-flex items-center gap-1 font-bold">
                              <IoWarningOutline /> [{alert.severity.toUpperCase()}] {alert.title}:
                            </span>{' '}
                            {alert.detail}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="space-y-2">
                      {p.items?.map((item) => {
                        const expired = isBatchExpired(item.expires_at);
                        const expiringSoon = isBatchExpiringSoon(item.expires_at);
                        const sub = subsByItemId.get(item.id);
                        return (
                          <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-muted px-3 py-2 text-sm dark:bg-surface-dark-muted">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <IoMedicalOutline className="text-brand-500" />
                                <span className="font-medium">{item.medicine?.name ?? 'Medicine'}</span>
                                {item.medicine?.generic_name && (
                                  <span className="text-xs text-muted-foreground">({item.medicine.generic_name})</span>
                                )}
                                {item.medicine?.is_controlled && (
                                  <Badge tone="danger">Controlled</Badge>
                                )}
                                <span className="text-xs text-muted-foreground">
                                  — {item.dosage}, {item.frequency} for {item.duration_days} days
                                </span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                {typeof item.stocked_qty === 'number' && (
                                  <Badge tone={item.stocked_qty > 0 ? 'success' : 'danger'}>
                                    Stock: {item.stocked_qty}
                                  </Badge>
                                )}
                                {typeof item.unit_price === 'number' && item.unit_price > 0 && (
                                  <span>৳{item.unit_price.toFixed(2)}/pack</span>
                                )}
                                {item.batch_no && <span>Batch: {item.batch_no}</span>}
                                {item.expires_at && (
                                  <Badge tone={expired ? 'danger' : expiringSoon ? 'warning' : 'neutral'}>
                                    {expired ? `Expired (${item.expires_at})` : `Exp: ${item.expires_at}`}
                                  </Badge>
                                )}
                                {sub && (
                                  <Badge tone={sub.status === 'approved' ? 'success' : sub.status === 'declined' ? 'danger' : 'warning'}>
                                    Sub ({sub.suggested_medicine?.name ?? 'Alt'}): {sub.status}
                                  </Badge>
                                )}
                              </div>
                            </div>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setSubTarget({
                                  shareId: p.share_id,
                                  itemId: item.id,
                                  originalName: item.medicine?.name ?? 'Medicine',
                                });
                                setSubSearch('');
                                setSubMed(null);
                                setSubReason('');
                              }}
                            >
                              <IoSwapHorizontalOutline /> Request Substitution
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 shrink-0">
                    {p.share_status === 'shared' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={updateStage.isPending}
                        onClick={() => updateStage.mutate(
                          { shareId: p.share_id, status: 'accepted' },
                          { onSuccess: () => toast('success', 'Prescription accepted') },
                        )}
                      >
                        Accept
                      </Button>
                    )}
                    {['shared', 'accepted'].includes(p.share_status) && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={updateStage.isPending}
                        onClick={() => updateStage.mutate(
                          {
                            shareId: p.share_id,
                            status: 'ready',
                            notes: p.delivery_requested ? 'Packed and ready for dispatch.' : 'Ready for counter pickup.',
                          },
                          { onSuccess: () => toast('success', 'Patient notified that order is ready') },
                        )}
                      >
                        Mark Ready
                      </Button>
                    )}
                    {someOutOfStock && !allOutOfStock && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={fulfill.isPending || hasExpiredStockedItem}
                        onClick={() => {
                          fulfill.mutate(
                            { shareId: p.share_id, partial: true, notes: 'Partial dispense (stocked items only).' },
                            {
                              onSuccess: () => toast('success', 'Partially dispensed available medicines.'),
                              onError: (e) => toast('error', e instanceof Error ? e.message : 'Partial dispense failed'),
                            },
                          );
                        }}
                      >
                        Partial Dispense
                      </Button>
                    )}
                    <Button
                      size="sm"
                      disabled={fulfill.isPending || someOutOfStock || hasExpiredStockedItem}
                      onClick={() => {
                        fulfill.mutate(
                          { shareId: p.share_id, partial: false },
                          {
                            onSuccess: () => toast('success', 'Prescription fulfilled and inventory adjusted.'),
                            onError: (e) => toast('error', e instanceof Error ? e.message : 'Fulfillment failed'),
                          },
                        );
                      }}
                    >
                      <IoCheckmarkCircleOutline className="mr-1.5" /> Full Dispense
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {fulfilledList.length > 0 && (
        <Card className="mb-6">
          <CardHeader title="Recent Dispense Receipts" subtitle="Audited pharmacy fulfillment receipts & printable records" />
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {fulfilledList.slice(0, 10).map((p) => (
              <div key={p.share_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-brand-700 dark:text-brand-300">
                      {p.receipt_code ?? `RX-${p.share_id.slice(0, 8).toUpperCase()}`}
                    </span>
                    <Badge tone={p.is_partial ? 'warning' : 'success'}>
                      {p.is_partial ? 'Partial Dispense' : 'Full Dispense'}
                    </Badge>
                    {p.patient_name && (
                      <span className="text-xs text-muted-foreground">
                        {p.patient_name} {p.patient_dhi_suffix ?? ''}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Dispensed {formatDateTime(p.share_updated_at)}
                    {p.dispensed_total != null ? ` · Total ৳${Number(p.dispensed_total).toFixed(2)}` : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const ok = openPrintablePrescriptionWindow({
                      rxId: p.id,
                      patientName: p.patient_name ?? 'MedSphere Patient',
                      patientDhi: p.patient_dhi_suffix ?? undefined,
                      doctorSpecialty: p.doctor?.specialty,
                      issuedAt: formatDateTime(p.created_at),
                      status: p.is_partial ? 'Partially Dispensed' : 'Dispensed',
                      receiptCode: p.receipt_code ?? `RX-${p.share_id.slice(0, 8).toUpperCase()}`,
                      dispensedTotal: p.dispensed_total ?? null,
                      isPartial: p.is_partial,
                      items: (p.items ?? []).map((item) => ({
                        name: item.medicine?.name ?? 'Medicine',
                        dosage: item.dosage,
                        frequency: item.frequency,
                        durationDays: item.duration_days,
                      })),
                    });
                    if (!ok) toast('error', 'Allow popups to print receipt');
                  }}
                >
                  <IoPrintOutline /> Print Receipt
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <CardHeader
          title="Pharmacy Stock, Batch &amp; Expiry"
          subtitle="Audited stock levels, batch numbers, and expiry dates enforced prior to dispensing"
        />
        <div className="p-5 space-y-5">
          {pharmacy ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_0.6fr_0.6fr_0.8fr_0.8fr_auto] items-end">
                <div className="relative">
                  <Input
                    label="Search medicine catalog"
                    value={medSearch}
                    onChange={(e) => {
                      setMedSearch(e.target.value);
                      setSelectedMed(null);
                    }}
                    placeholder="Type at least 2 characters (e.g. Paracetamol)…"
                  />
                  {medSearch.trim().length >= 2 && !selectedMed && (medCatalog.data ?? []).length > 0 && (
                    <div className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-slate-200 bg-surface shadow-lg dark:border-white/10 dark:bg-surface-dark-soft">
                      {(medCatalog.data ?? []).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setSelectedMed({ id: m.id, name: m.name });
                            setMedSearch(m.name);
                          }}
                          className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-surface-dark-muted"
                        >
                          <span className="font-medium">{m.name}</span>
                          {m.strength && <span className="ml-2 text-xs text-slate-400">{m.strength}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <Input label="Quantity" type="number" min={0} value={qtyInput} onChange={(e) => setQtyInput(e.target.value)} />
                <Input label="Unit price (৳)" type="number" min={0} step="0.01" value={priceInput} onChange={(e) => setPriceInput(e.target.value)} />
                <Input label="Batch No" value={batchInput} onChange={(e) => setBatchInput(e.target.value)} placeholder="e.g. B-2026-04" />
                <Input label="Expiry date" type="date" value={expiryInput} onChange={(e) => setExpiryInput(e.target.value)} />
                <Button
                  disabled={!selectedMed || saveInventory.isPending}
                  loading={saveInventory.isPending}
                  onClick={() => {
                    if (!selectedMed) return;
                    const q = Math.max(0, Number.parseInt(qtyInput, 10) || 0);
                    const pr = Math.max(0, Number.parseFloat(priceInput) || 0);
                    saveInventory.mutate(
                      {
                        pharmacyId: pharmacy.id,
                        medicineId: selectedMed.id,
                        quantity: q,
                        price: pr,
                        batchNo: batchInput.trim() || null,
                        expiresAt: expiryInput || null,
                      },
                      {
                        onSuccess: () => {
                          toast('success', 'Pharmacy stock updated');
                          setSelectedMed(null);
                          setMedSearch('');
                          setBatchInput('');
                          setExpiryInput('');
                        },
                      },
                    );
                  }}
                >
                  Save stock
                </Button>
              </div>

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-white/5 dark:border-white/10">
                {!(inventory ?? []).length && (
                  <p className="p-4 text-sm text-slate-500">No medicine SKUs stocked yet. Search the catalog above to add stock.</p>
                )}
                {(inventory ?? []).map((row) => {
                  const expired = isBatchExpired(row.expires_at);
                  const expiringSoon = isBatchExpiringSoon(row.expires_at);
                  return (
                    <div key={row.medicine_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium text-slate-900 dark:text-white">{row.medicine?.name ?? row.medicine_id}</p>
                          {row.medicine?.is_controlled && <Badge tone="danger">Controlled</Badge>}
                        </div>
                        <p className="text-xs text-slate-400">
                          {[
                            row.medicine?.generic_name,
                            row.medicine?.strength,
                            row.medicine?.form,
                            row.batch_no ? `Batch ${row.batch_no}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'Standard catalog item'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        {row.expires_at && (
                          <Badge tone={expired ? 'danger' : expiringSoon ? 'warning' : 'neutral'}>
                            {expired ? `Expired ${row.expires_at}` : `Exp ${row.expires_at}`}
                          </Badge>
                        )}
                        <Badge tone={row.quantity > 5 ? 'success' : row.quantity > 0 ? 'warning' : 'danger'}>
                          {row.quantity} in stock
                        </Badge>
                        <span className="font-semibold">৳{Number(row.price).toFixed(2)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <EmptyState title="Verified pharmacy profile required" hint="Complete pharmacy onboarding to manage inventory." />
          )}
        </div>
      </Card>

      <Modal
        open={Boolean(subTarget)}
        onClose={() => setSubTarget(null)}
        title="Request Generic / Alternative Substitution"
      >
        <div className="space-y-4">
          <div className="rounded-xl bg-surface-muted p-3 text-sm dark:bg-surface-dark-muted">
            <span className="text-xs text-muted-foreground">Prescribed item</span>
            <p className="font-semibold">{subTarget?.originalName}</p>
          </div>
          <div className="relative">
            <Input
              label="Search equivalent / generic medicine"
              value={subSearch}
              onChange={(e) => {
                setSubSearch(e.target.value);
                setSubMed(null);
              }}
              placeholder="Type medicine name (min 2 chars)…"
            />
            {subSearch.trim().length >= 2 && !subMed && (subCatalog.data ?? []).length > 0 && (
              <div className="mt-1 max-h-40 overflow-y-auto rounded-xl border border-slate-200 bg-surface shadow dark:border-white/10 dark:bg-surface-dark-soft">
                {(subCatalog.data ?? []).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSubMed({ id: m.id, name: m.name });
                      setSubSearch(m.name);
                    }}
                    className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-surface-dark-muted"
                  >
                    <span className="font-medium">{m.name}</span>
                    {m.generic_name && <span className="ml-2 text-xs text-slate-400">({m.generic_name})</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            Clinical / inventory reason for prescriber approval
            <textarea
              className="mt-1 min-h-20 w-full rounded-xl border border-slate-300 bg-surface px-3 py-2 text-sm dark:border-white/15 dark:bg-surface-dark-muted"
              value={subReason}
              onChange={(e) => setSubReason(e.target.value)}
              placeholder="e.g. Prescribed brand out of stock; same generic molecule 500mg available in stock."
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSubTarget(null)}>Cancel</Button>
            <Button
              loading={requestSubstitution.isPending}
              disabled={!subTarget || !subMed || subReason.trim().length < 4}
              onClick={() => {
                if (!subTarget || !subMed) return;
                requestSubstitution.mutate(
                  {
                    shareId: subTarget.shareId,
                    itemId: subTarget.itemId,
                    suggestedMedicineId: subMed.id,
                    reason: subReason,
                  },
                  {
                    onSuccess: () => {
                      toast('success', 'Substitution request sent to prescribing doctor');
                      setSubTarget(null);
                    },
                    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to send request'),
                  },
                );
              }}
            >
              Send to Prescriber
            </Button>
          </div>
        </div>
      </Modal>
    </PageTransition>
  );
}
