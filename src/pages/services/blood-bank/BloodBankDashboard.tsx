import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { KpiCard, EmptyState, PageHeader } from '@/components/ui/KpiCard';
import { PageTransition } from '@/components/transitions/PageTransition';
import { cn, formatDateTime } from '@/lib/utils';
import { useMemo, useState, type FormEvent } from 'react';
import { IoWaterOutline, IoMegaphoneOutline, IoPeopleOutline } from 'react-icons/io5';
import { BloodOfferInbox } from '@/components/blood/BloodOfferInbox';
import { BloodBankCommitmentInbox } from '@/components/blood/BloodBankCommitmentInbox';
import * as bloodQueries from '@/hooks/queries/useBloodQueries';
import { HospitalBloodRequisitions } from '@/components/blood/HospitalBloodRequisitions';
import { AiDemandForecast } from '@/components/intelligence/AiDemandForecast';
import { FacilityOnboardingCard } from '@/components/facility/FacilityOnboardingCard';
import { bloodService, type BloodDonorDeferral } from '@/services/blood.service';
import { BLOOD_GROUPS, URGENCY_LEVELS, BLOOD_COMPAT, type BloodGroup, type BloodUnitBag, type Urgency } from '@/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useUiStore } from '@/stores/uiStore';

const URGENCY_RANK: Record<Urgency, number> = {
  critical: 0,
  high: 1,
  standard: 2,
  low: 3,
};

const COMPONENT_TYPES: Array<{ value: BloodUnitBag['component_type']; label: string }> = [
  { value: 'whole_blood', label: 'Whole Blood' },
  { value: 'prbc', label: 'Packed Red Blood Cells (PRBC)' },
  { value: 'platelets', label: 'Platelets' },
  { value: 'ffp', label: 'Fresh Frozen Plasma (FFP)' },
  { value: 'cryo', label: 'Cryoprecipitate' },
];

const emptyBagsResult: { data: BloodUnitBag[]; isLoading: boolean } = { data: [], isLoading: false };
const emptyDeferralsResult: { data: BloodDonorDeferral[]; isLoading: boolean } = { data: [], isLoading: false };

function pickHook<A extends unknown[], R>(
  getter: () => ((...args: A) => R) | undefined,
  fallback: (...args: A) => R,
): (...args: A) => R {
  try {
    return getter() ?? fallback;
  } catch {
    return fallback;
  }
}

const useBloodUnitBagsSafe = pickHook<[string | undefined], { data?: BloodUnitBag[]; isLoading: boolean }>(
  () => bloodQueries.useBloodUnitBags,
  () => emptyBagsResult,
);
const useAddBloodUnitBagSafe = pickHook<[], {
  mutate: (vars: {
    bankId: string;
    bagCode: string;
    bloodGroup: BloodGroup;
    componentType: BloodUnitBag['component_type'];
    expiresAt: string;
    ttiStatus?: BloodUnitBag['tti_status'];
    crossmatchPatientDhi?: string;
  }, opts?: { onSuccess?: () => void }) => void;
  isPending: boolean;
}>(
  () => bloodQueries.useAddBloodUnitBag,
  () => ({ mutate: () => undefined, isPending: false }),
);
const useDonorDeferralsSafe = pickHook<[string | undefined], { data?: BloodDonorDeferral[]; isLoading: boolean }>(
  () => bloodQueries.useDonorDeferrals,
  () => emptyDeferralsResult,
);
const useRecordDonorDeferralSafe = pickHook<[], {
  mutate: (vars: {
    bankId: string;
    donorDhi: string;
    deferralType: 'temporary' | 'permanent';
    reason: string;
    eligibleAfter?: string | null;
  }, opts?: { onSuccess?: () => void }) => void;
  isPending: boolean;
}>(
  () => bloodQueries.useRecordDonorDeferral,
  () => ({ mutate: () => undefined, isPending: false }),
);

export default function BloodBankDashboard() {
  const { data: bank, isLoading: bankLoading } = bloodQueries.useMyBank();
  const { data: inventory } = bloodQueries.useBloodInventory(bank?.id);
  const { data: allRequests } = bloodQueries.useBloodRequests();
  const requests = (allRequests ?? []).filter(
    (r) => r.status !== 'fulfilled' && r.status !== 'cancelled' && r.status !== 'expired',
  );
  const { data: unitBags } = useBloodUnitBagsSafe(bank?.id);
  const { data: deferrals } = useDonorDeferralsSafe(bank?.id);
  const createRequest = bloodQueries.useCreateBloodRequest();
  const addUnitBag = useAddBloodUnitBagSafe();
  const recordDeferral = useRecordDonorDeferralSafe();
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  const upsert = useMutation({
    mutationFn: (rows: Parameters<typeof bloodService.upsertInventory>[0]) => bloodService.upsertInventory(rows),
    onSuccess: () => { toast('success', 'Inventory updated'); void qc.invalidateQueries({ queryKey: ['blood-inventory'] }); },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Inventory update failed'),
  });

  const [requestOpen, setRequestOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<BloodGroup | null>(null);
  const [unitsInput, setUnitsInput] = useState('0');
  const [form, setForm] = useState({ patient_name: '', blood_group: 'O+' as BloodGroup, units: 1, urgency: 'standard' as Urgency });

  const [bagCode, setBagCode] = useState('');
  const [bagBloodGroup, setBagBloodGroup] = useState<BloodGroup>('O+');
  const [componentType, setComponentType] = useState<BloodUnitBag['component_type']>('prbc');
  const [bagExpiresAt, setBagExpiresAt] = useState('');
  const [ttiStatus, setTtiStatus] = useState<BloodUnitBag['tti_status']>('cleared');
  const [crossmatchDhi, setCrossmatchDhi] = useState('');

  const [deferralDonorDhi, setDeferralDonorDhi] = useState('');
  const [deferralType, setDeferralType] = useState<'temporary' | 'permanent'>('temporary');
  const [deferralEligibleAfter, setDeferralEligibleAfter] = useState('');
  const [deferralReason, setDeferralReason] = useState('');
  const invMap = useMemo(
    () => new Map((inventory ?? []).map((r) => [r.blood_group, r])),
    [inventory],
  );
  const totalUnits = (inventory ?? []).reduce((a, r) => a + r.units_available, 0);
  const totalReserved = (inventory ?? []).reduce((a, r) => a + (r.units_reserved ?? 0), 0);

  const sortedRequests = useMemo(
    () =>
      (requests ?? [])
        .slice()
        .sort(
          (a, b) =>
            (URGENCY_RANK[a.urgency] ?? 99) - (URGENCY_RANK[b.urgency] ?? 99) ||
            Date.parse(b.created_at) - Date.parse(a.created_at),
        ),
    [requests],
  );

  const forecastHistory = useMemo(
    () =>
      BLOOD_GROUPS.map((bg) => ({
        blood_group: bg,
        units_available: invMap.get(bg)?.units_available ?? 0,
        units_reserved: invMap.get(bg)?.units_reserved ?? 0,
        open_requests: (requests ?? []).filter((r) => r.blood_group === bg).reduce((acc, r) => acc + r.units, 0),
      })),
    [invMap, requests],
  );

  const submitUnitBag = (e: FormEvent) => {
    e.preventDefault();
    if (!bank || !bagCode.trim() || !bagExpiresAt) return;
    addUnitBag.mutate(
      {
        bankId: bank.id,
        bagCode: bagCode.trim(),
        bloodGroup: bagBloodGroup,
        componentType,
        expiresAt: bagExpiresAt,
        ttiStatus,
        crossmatchPatientDhi: crossmatchDhi.trim() || undefined,
      },
      {
        onSuccess: () => {
          setBagCode('');
          setCrossmatchDhi('');
          setBagExpiresAt('');
          setTtiStatus('cleared');
        },
      },
    );
  };

  const submitDeferral = (e: FormEvent) => {
    e.preventDefault();
    if (!bank || !deferralDonorDhi.trim() || deferralReason.trim().length < 3) return;
    recordDeferral.mutate(
      {
        bankId: bank.id,
        donorDhi: deferralDonorDhi.trim(),
        deferralType,
        reason: deferralReason.trim(),
        eligibleAfter: deferralType === 'temporary' ? (deferralEligibleAfter || null) : null,
      },
      {
        onSuccess: () => {
          setDeferralDonorDhi('');
          setDeferralReason('');
          setDeferralEligibleAfter('');
        },
      },
    );
  };

  return (
    <PageTransition>
      <PageHeader title={bank ? bank.name : 'Blood network'}
        subtitle="Live inventory, emergency requests and donation campaigns"
        actions={<Button variant="danger" onClick={() => setRequestOpen(true)}>Request blood</Button>} />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <KpiCard label="Total units available" value={totalUnits} icon={<IoWaterOutline className="h-5 w-5" />} />
        <KpiCard label="Open requests" value={sortedRequests.length} icon={<IoMegaphoneOutline className="h-5 w-5" />} />
        <KpiCard label="Reserved units in transit" value={totalReserved} icon={<IoPeopleOutline className="h-5 w-5" />} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {!bankLoading && (!bank || (bank.verification && bank.verification !== 'verified')) && (
          <div className="lg:col-span-2">
            <FacilityOnboardingCard
              kind="blood_bank"
              existingStatus={bank?.verification}
              facilityName={bank?.name}
            />
          </div>
        )}
        {bank && <BloodOfferInbox bankId={bank.id} />}
        {bank && <BloodBankCommitmentInbox bankId={bank.id} />}
        {bank && (
          <Card>
            <CardHeader title="Inventory" subtitle="Tap a cell to adjust stock (audited)" />
            <div className="grid grid-cols-4 gap-2 p-5">
              {BLOOD_GROUPS.map((bg) => {
                const row = invMap.get(bg);
                const low = (row?.units_available ?? 0) < 5;
                return (
                  <button
                    key={bg}
                    type="button"
                    onClick={() => {
                      setEditingGroup(bg);
                      setUnitsInput(String(row?.units_available ?? 0));
                    }}
                    className={cn('rounded-xl border p-3 text-center transition-colors',
                      low ? 'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950' : 'border-slate-200 dark:border-white/10')}
                  >
                    <p className="text-sm font-bold">{bg}</p>
                    <p className={cn('text-lg font-semibold', low ? 'text-danger' : 'text-slate-700 dark:text-slate-200')}>
                      {row?.units_available ?? 0}
                    </p>
                    <p className="text-[10px] text-slate-400">units</p>
                  </button>
                );
              })}
            </div>
          </Card>
        )}

        {bank && <HospitalBloodRequisitions bankId={bank.id} />}

        <Card>
          <CardHeader title="Open requests" subtitle="Most urgent first" />
          <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-white/5">
            {sortedRequests.map((r) => (
              <li key={r.id} className="flex items-center justify-between px-5 py-3.5">
                <div>
                  <p className="text-sm font-medium">{r.patient_name} needs {r.units}u of <span className="font-bold text-danger">{r.blood_group}</span></p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Compatible donors: {BLOOD_GROUPS.filter((d) => BLOOD_COMPAT[d].includes(r.blood_group)).join(', ')}
                    {r.needed_by ? ` · by ${formatDateTime(r.needed_by)}` : ''}
                  </p>
                </div>
                <Badge tone={r.urgency === 'critical' ? 'danger' : r.urgency === 'high' ? 'warning' : 'neutral'}>{r.urgency}</Badge>
              </li>
            ))}
            {sortedRequests.length === 0 && <li className="p-5"><EmptyState title="No open requests" /></li>}
          </ul>
        </Card>

        {bank && <AiDemandForecast historyData={forecastHistory} />}

        {bank && (
          <Card className="lg:col-span-2">
            <CardHeader
              title="Blood Component Unit Bags & Cross-Match"
              subtitle="Track individual component units (Whole Blood, PRBC, Platelets, FFP, Cryo), TTI screening, expiry, and recipient cross-match"
            />
            <div className="grid gap-6 p-5 lg:grid-cols-[1fr_1.3fr]">
              <form onSubmit={submitUnitBag} className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-white/10">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    label="Bag code"
                    placeholder="e.g. BAG-2026-001"
                    value={bagCode}
                    onChange={(e) => setBagCode(e.target.value)}
                    required
                  />
                  <Select
                    label="Blood group"
                    value={bagBloodGroup}
                    onChange={(e) => setBagBloodGroup(e.target.value as BloodGroup)}
                  >
                    {BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b}</option>)}
                  </Select>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    label="Component type"
                    value={componentType}
                    onChange={(e) => setComponentType(e.target.value as BloodUnitBag['component_type'])}
                  >
                    {COMPONENT_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </Select>
                  <Input
                    label="Expiry date"
                    type="date"
                    value={bagExpiresAt}
                    onChange={(e) => setBagExpiresAt(e.target.value)}
                    required
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    label="TTI screening status"
                    value={ttiStatus}
                    onChange={(e) => setTtiStatus(e.target.value as BloodUnitBag['tti_status'])}
                  >
                    <option value="cleared">Cleared (Negative)</option>
                    <option value="pending">Pending</option>
                    <option value="reactive">Reactive (Quarantine)</option>
                  </Select>
                  <Input
                    label="Cross-match patient DHI (optional)"
                    placeholder="e.g. MSH-123456"
                    value={crossmatchDhi}
                    onChange={(e) => setCrossmatchDhi(e.target.value)}
                  />
                </div>
                <Button type="submit" loading={addUnitBag.isPending} disabled={!bagCode.trim() || !bagExpiresAt}>
                  Register unit bag
                </Button>
              </form>

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-white/5 dark:border-white/10">
                {(unitBags ?? []).map((bag) => (
                  <div key={bag.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold">{bag.bag_code}</span>
                        <Badge tone="brand">{bag.blood_group}</Badge>
                        <Badge tone="neutral">{bag.component_type.replace('_', ' ')}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Expires {bag.expires_at}
                        {bag.crossmatch_patient_dhi ? ` · Cross-matched: ${bag.crossmatch_patient_dhi}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={bag.tti_status === 'cleared' ? 'success' : bag.tti_status === 'reactive' ? 'danger' : 'warning'}>
                        TTI: {bag.tti_status}
                      </Badge>
                      <Badge tone={bag.status === 'quarantined' || bag.status === 'discarded' ? 'danger' : bag.status === 'available' ? 'success' : 'info'}>
                        {bag.status}
                      </Badge>
                    </div>
                  </div>
                ))}
                {!(unitBags ?? []).length && (
                  <div className="p-6"><EmptyState title="No component bags tracked" hint="Register blood component unit bags with TTI screening and expiry." /></div>
                )}
              </div>
            </div>
          </Card>
        )}

        {bank && (
          <Card className="lg:col-span-2">
            <CardHeader
              title="Donor Deferrals"
              subtitle="Log temporary or permanent donor deferrals by Digital Health ID; automatically updates donor eligibility"
            />
            <div className="grid gap-6 p-5 lg:grid-cols-[1fr_1.3fr]">
              <form onSubmit={submitDeferral} className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-white/10">
                <Input
                  label="Donor Digital Health ID"
                  placeholder="e.g. MSH-000123"
                  value={deferralDonorDhi}
                  onChange={(e) => setDeferralDonorDhi(e.target.value)}
                  required
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    label="Deferral type"
                    value={deferralType}
                    onChange={(e) => setDeferralType(e.target.value as 'temporary' | 'permanent')}
                  >
                    <option value="temporary">Temporary</option>
                    <option value="permanent">Permanent</option>
                  </Select>
                  {deferralType === 'temporary' && (
                    <Input
                      label="Eligible after (optional)"
                      type="date"
                      value={deferralEligibleAfter}
                      onChange={(e) => setDeferralEligibleAfter(e.target.value)}
                    />
                  )}
                </div>
                <Input
                  label="Deferral reason"
                  placeholder="e.g. Low hemoglobin (< 12.5 g/dL) or recent travel"
                  value={deferralReason}
                  onChange={(e) => setDeferralReason(e.target.value)}
                  required
                />
                <Button type="submit" variant="danger" loading={recordDeferral.isPending} disabled={!deferralDonorDhi.trim() || deferralReason.trim().length < 3}>
                  Record deferral
                </Button>
              </form>

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-white/5 dark:border-white/10">
                {(deferrals ?? []).map((def) => (
                  <div key={def.id} className="flex flex-wrap items-start justify-between gap-3 p-3.5">
                    <div>
                      <p className="font-mono text-sm font-semibold">{def.donor_dhi}</p>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{def.reason}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        Recorded {formatDateTime(def.created_at)}
                        {def.eligible_after ? ` · Eligible after ${def.eligible_after}` : ''}
                      </p>
                    </div>
                    <Badge tone={def.deferral_type === 'permanent' ? 'danger' : 'warning'}>
                      {def.deferral_type}
                    </Badge>
                  </div>
                ))}
                {!(deferrals ?? []).length && (
                  <div className="p-6"><EmptyState title="No donor deferrals recorded" hint="Temporary or permanent clinical deferrals appear here." /></div>
                )}
              </div>
            </div>
          </Card>
        )}
      </div>

      <Modal open={requestOpen} onClose={() => setRequestOpen(false)} title="Emergency blood request">
        <div className="space-y-4">
          <Input label="Patient name" value={form.patient_name} onChange={(e) => setForm({ ...form, patient_name: e.target.value })} />
          <div className="grid grid-cols-3 gap-3">
            <Select label="Group" value={form.blood_group} onChange={(e) => setForm({ ...form, blood_group: e.target.value as BloodGroup })}>
              {BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b}</option>)}
            </Select>
            <Input label="Units" type="number" min={1} value={form.units} onChange={(e) => setForm({ ...form, units: Number(e.target.value) })} />
            <Select label="Urgency" value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value as Urgency })}>
              {URGENCY_LEVELS.map((u) => <option key={u} value={u}>{u}</option>)}
            </Select>
          </div>
          <Button className="w-full" variant="danger" loading={createRequest.isPending}
            disabled={!form.patient_name}
            onClick={() => createRequest.mutate(form, { onSuccess: () => setRequestOpen(false) })}>
            Broadcast request
          </Button>
        </div>
      </Modal>

      <Modal
        open={!!editingGroup}
        onClose={() => setEditingGroup(null)}
        title={editingGroup ? `Update ${editingGroup} inventory` : 'Update inventory'}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!bank || !editingGroup) return;
            const units = Number.parseInt(unitsInput, 10);
            if (Number.isNaN(units) || units < 0) {
              toast('error', 'Enter a valid non-negative unit count');
              return;
            }
            upsert.mutate(
              [{ bank_id: bank.id, blood_group: editingGroup, units_available: units }],
              { onSuccess: () => setEditingGroup(null) },
            );
          }}
        >
          <Input
            label="Units available"
            type="number"
            min={0}
            value={unitsInput}
            onChange={(e) => setUnitsInput(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setEditingGroup(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={upsert.isPending}>
              Save inventory
            </Button>
          </div>
        </form>
      </Modal>
    </PageTransition>
  );
}
