import { useMemo, useState } from 'react';
import { AlertTriangle, Clock3, MapPin, Phone, ShieldCheck, Users } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { Input, Select } from '@/components/ui/Input';
import { BLOOD_COMPAT, BLOOD_GROUPS, type BloodGroup } from '@/types';
import {
  useCreateHospitalBloodBroadcast,
  useHospitalBloodBroadcastResponses,
  useHospitalBloodBroadcasts,
  useConfirmHospitalBloodResponse,
  useDeclineHospitalBloodResponse,
  useCloseHospitalBloodBroadcast,
} from '@/hooks/queries/useBloodBroadcastQueries';
import { useHospitalEligibleDonors } from '@/hooks/queries/useBloodQueries';
import { useBloodRequestCoverage } from '@/hooks/queries/useBloodFulfillmentQueries';
import {
  BROADCAST_TIME_PRESETS,
  EMERGENCY_REASON_PRESETS,
  formatCalendarDateDisplay,
  minutesFromNowToLocalDateTime,
} from '@/lib/bloodEligibility';

export function HospitalLifeSavingBlood({ hospitalId }: { hospitalId: string }) {
  const broadcasts = useHospitalBloodBroadcasts(hospitalId);
  const eligibleDonors = useHospitalEligibleDonors(hospitalId);
  const create = useCreateHospitalBloodBroadcast();
  const confirm = useConfirmHospitalBloodResponse();
  const decline = useDeclineHospitalBloodResponse();
  const close = useCloseHospitalBloodBroadcast();

  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [donorGroupFilter, setDonorGroupFilter] = useState<BloodGroup | 'ALL'>('ALL');
  const [form, setForm] = useState({
    patientName: '',
    bloodGroup: 'O+' as BloodGroup,
    units: 1,
    mode: 'normal' as 'normal' | 'emergency',
    reasonPreset: EMERGENCY_REASON_PRESETS[0] as string,
    customReason: '',
    neededBy: '',
    duration: 1440,
    target: '',
  });

  const responses = useHospitalBloodBroadcastResponses(selected ?? undefined);
  const coverage = useBloodRequestCoverage(selected ?? undefined, hospitalId);

  const filteredEligibleDonors = useMemo(() => {
    const list = eligibleDonors.data ?? [];
    if (donorGroupFilter === 'ALL') return list;
    return list.filter((d) => d.blood_group === donorGroupFilter);
  }, [eligibleDonors.data, donorGroupFilter]);

  const compatibleEligibleCount = useMemo(() => {
    const list = eligibleDonors.data ?? [];
    return list.filter((d) => BLOOD_COMPAT[d.blood_group]?.includes(form.bloodGroup)).length;
  }, [eligibleDonors.data, form.bloodGroup]);

  const applyTimePreset = (minutes: number) => {
    const nextDuration =
      form.mode === 'emergency' ? Math.min(minutes, 1440) : Math.min(minutes, 10080);
    setForm((prev) => ({
      ...prev,
      neededBy: minutesFromNowToLocalDateTime(minutes),
      duration: nextDuration,
    }));
  };

  const openBroadcastForGroup = (bloodGroup: BloodGroup, mode: 'normal' | 'emergency' = 'emergency') => {
    setForm((prev) => ({
      ...prev,
      bloodGroup,
      mode,
      neededBy: prev.neededBy || minutesFromNowToLocalDateTime(60),
      duration: mode === 'emergency' ? Math.min(prev.duration, 1440) : prev.duration,
    }));
    setOpen(true);
  };

  const resolvedReason = (() => {
    if (form.reasonPreset === 'Other Emergency') {
      return form.customReason.trim() || 'Other Emergency';
    }
    return form.customReason.trim()
      ? `${form.reasonPreset} — ${form.customReason.trim()}`
      : form.reasonPreset;
  })();

  const submit = () => {
    if (!form.patientName.trim() || form.units < 1) return;
    if (form.mode === 'emergency' && !form.neededBy) return;
    const neededBy = form.neededBy ? new Date(form.neededBy).toISOString() : undefined;
    create.mutate(
      {
        hospitalId,
        patientName: form.patientName,
        bloodGroup: form.bloodGroup,
        units: form.units,
        broadcastMode: form.mode,
        urgency: form.mode === 'emergency' ? 'critical' : 'standard',
        neededBy,
        durationMinutes: form.duration,
        donorTargetCount: form.target ? Number(form.target) : undefined,
        emergencyReason: resolvedReason.slice(0, 160),
      },
      {
        onSuccess: () => {
          setOpen(false);
          setSelected(null);
          setForm((prev) => ({
            ...prev,
            patientName: '',
            units: 1,
            customReason: '',
            target: '',
          }));
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      <Card className="mt-6 border-rose-200 dark:border-rose-900">
        <CardHeader
          title="Life-saving donor broadcasts"
          subtitle="Broadcast to compatible, eligible, available and currently uncommitted donors in this hospital's city."
          action={
            <Button variant="danger" onClick={() => setOpen(true)}>
              New donor broadcast
            </Button>
          }
        />
        <div className="divide-y divide-slate-100 dark:divide-white/5">
          {(broadcasts.data ?? []).map((b) => {
            const active =
              !b.broadcast_closed_at &&
              b.broadcast_expires_at &&
              new Date(b.broadcast_expires_at) > new Date() &&
              b.status !== 'fulfilled';
            return (
              <div
                key={b.request_id}
                className={
                  b.broadcast_mode === 'emergency'
                    ? 'bg-red-50/70 p-5 dark:bg-red-950/20'
                    : 'p-5'
                }
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={b.broadcast_mode === 'emergency' ? 'danger' : 'info'}>
                        {b.broadcast_mode === 'emergency' ? 'EMERGENCY' : 'NORMAL'}
                      </Badge>
                      <span className="font-semibold">
                        {b.blood_group} · {b.units} unit(s)
                      </span>
                      <Badge
                        tone={b.status === 'fulfilled' ? 'success' : active ? 'brand' : 'neutral'}
                      >
                        {b.status}
                      </Badge>
                      {b.emergency_reason && <Badge tone="warning">{b.emergency_reason}</Badge>}
                    </div>
                    <p className="mt-1 text-sm text-slate-500">
                      {b.patient_name} · {b.response_count}
                      {b.donor_target_count ? '/' + b.donor_target_count : ''} donor responses
                      {b.needed_by ? ' · needed by ' + new Date(b.needed_by).toLocaleString() : ''}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {b.broadcast_expires_at
                        ? 'expires ' + new Date(b.broadcast_expires_at).toLocaleString()
                        : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setSelected(b.request_id)}
                    >
                      <Users className="mr-1 h-4 w-4" aria-hidden="true" />
                      View donor queue
                    </Button>
                    {active && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={close.isPending}
                        onClick={() => close.mutate(b.request_id)}
                      >
                        Stop broadcast
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {!broadcasts.data?.length && (
            <div className="p-6 text-sm text-slate-500">
              No donor broadcasts yet. Stored blood-bank requisitions remain available below.
            </div>
          )}
        </div>
      </Card>

      {/* Eligible Donors Directory (4-month rule & citizen privacy opt-in enforced by RPC) */}
      <Card>
        <CardHeader
          title={`Eligible donors in your city (${filteredEligibleDonors.length})`}
          subtitle="Only citizens who have completed their 4-month recovery window, have no active deferral, and enabled availability appear here. Names and phones are shown only when the citizen opts in."
          action={
            <select
              aria-label="Filter eligible donors by blood group"
              value={donorGroupFilter}
              onChange={(e) => setDonorGroupFilter(e.target.value as BloodGroup | 'ALL')}
              className="rounded-xl border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium dark:border-white/15 dark:bg-surface-dark-muted"
            >
              <option value="ALL">All blood groups</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
          }
        />
        <div className="divide-y divide-slate-100 dark:divide-white/5">
          {eligibleDonors.isLoading && (
            <div className="p-6 text-sm text-slate-500">Loading eligible donors…</div>
          )}
          {!eligibleDonors.isLoading && filteredEligibleDonors.length === 0 && (
            <div className="p-6 text-sm text-slate-500">
              No currently eligible and available donors match this filter in your city.
            </div>
          )}
          {filteredEligibleDonors.map((d) => (
            <div
              key={d.donor_id}
              className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="danger">{d.blood_group}</Badge>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {d.share_name && d.donor_name ? d.donor_name : 'Anonymous eligible donor'}
                  </span>
                  {!d.share_name && (
                    <Badge tone="neutral">Name private</Badge>
                  )}
                  <Badge tone="success">Eligible now</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    {d.donor_city ?? 'Your city'}
                    {d.distance_km != null ? ` · ${d.distance_km} km` : ''}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                    {d.share_phone && d.donor_phone ? (
                      <a
                        href={`tel:${d.donor_phone}`}
                        className="font-medium text-brand-600 hover:underline dark:text-brand-400"
                      >
                        {d.donor_phone}
                      </a>
                    ) : (
                      'Phone private (reachable via broadcast)'
                    )}
                  </span>
                  <span>
                    {d.last_donation_at
                      ? `Last donated ${formatCalendarDateDisplay(d.last_donation_at)}`
                      : 'First-time registered donor'}
                  </span>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => openBroadcastForGroup(d.blood_group, 'emergency')}
              >
                <ShieldCheck className="mr-1.5 h-4 w-4 text-rose-500" aria-hidden="true" />
                Broadcast {d.blood_group}
              </Button>
            </div>
          ))}
        </div>
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Create life-saving donor broadcast"
        wide
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            Use emergency only when blood is genuinely time-critical. All eligible donors in your city whose 4-month recovery window is clear will be alerted; donor screening remains mandatory.
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            <strong>{compatibleEligibleCount}</strong> eligible &amp; available compatible donor
            {compatibleEligibleCount === 1 ? '' : 's'} in your city can receive this{' '}
            <strong>{form.bloodGroup}</strong> broadcast right now.
          </div>

          <Input
            label="Patient name (internal hospital record only — never shown to donors)"
            value={form.patientName}
            onChange={(e) => setForm({ ...form, patientName: e.target.value })}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Select
              label="Blood group"
              value={form.bloodGroup}
              onChange={(e) => setForm({ ...form, bloodGroup: e.target.value as BloodGroup })}
            >
              {BLOOD_GROUPS.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </Select>
            <Input
              label="Units"
              type="number"
              min={1}
              value={form.units}
              onChange={(e) => setForm({ ...form, units: Number(e.target.value) })}
            />
            <Select
              label="Mode"
              value={form.mode}
              onChange={(e) => {
                const mode = e.target.value as 'normal' | 'emergency';
                setForm({
                  ...form,
                  mode,
                  duration: mode === 'emergency' ? Math.min(form.duration, 1440) : form.duration,
                });
              }}
            >
              <option value="normal">Normal</option>
              <option value="emergency">Emergency</option>
            </Select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Emergency / clinical reason (shown to compatible donors)"
              value={form.reasonPreset}
              onChange={(e) => setForm({ ...form, reasonPreset: e.target.value })}
            >
              {EMERGENCY_REASON_PRESETS.map((reason) => (
                <option key={reason} value={reason}>
                  {reason}
                </option>
              ))}
            </Select>
            <Input
              label="Additional non-PII context (optional)"
              placeholder="e.g. Trauma ward ER-2, post-partum hemorrhage"
              maxLength={100}
              value={form.customReason}
              onChange={(e) => setForm({ ...form, customReason: e.target.value })}
            />
          </div>

          {form.mode === 'emergency' && (
            <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Emergency broadcasts trigger a blinking red alert on eligible citizens&apos; dashboards and require a needed-by time limit.
              </span>
            </div>
          )}

          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
              Quick time-limit presets
            </p>
            <div className="flex flex-wrap gap-2">
              {BROADCAST_TIME_PRESETS.map((preset) => (
                <Button
                  key={preset.label}
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => applyTimePreset(preset.minutes)}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Needed by"
              type="datetime-local"
              value={form.neededBy}
              onChange={(e) => setForm({ ...form, neededBy: e.target.value })}
            />
            <Input
              label="Broadcast duration (minutes)"
              type="number"
              min={15}
              max={form.mode === 'emergency' ? 1440 : 10080}
              value={form.duration}
              onChange={(e) => setForm({ ...form, duration: Number(e.target.value) })}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Stop after donor responses (optional)"
              type="number"
              min={1}
              max={1000}
              value={form.target}
              onChange={(e) => setForm({ ...form, target: e.target.value })}
            />
            <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500 dark:bg-white/5">
              <Clock3 className="mr-1 inline h-4 w-4" aria-hidden="true" />
              Broadcast automatically closes at expiry or when the donor target is reached.
            </div>
          </div>

          <Button
            className="w-full"
            variant="danger"
            loading={create.isPending}
            disabled={
              !form.patientName.trim() ||
              form.units < 1 ||
              (form.mode === 'emergency' && !form.neededBy)
            }
            onClick={submit}
          >
            Activate donor broadcast
          </Button>
        </div>
      </Modal>

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title="Donor response & fulfillment"
        wide
      >
        <div className="space-y-4">
          {coverage.data?.[0] && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ['Requested', coverage.data[0].units_requested],
                ['Blood received', coverage.data[0].units_fulfilled],
                ['Donor committed', coverage.data[0].donor_committed_units],
                ['Still uncovered', coverage.data[0].remaining_uncovered_units],
              ].map(([label, value]) => (
                <div
                  key={label as string}
                  className="rounded-xl border border-slate-200 p-3 dark:border-white/10"
                >
                  <p className="text-[11px] text-slate-500">{label}</p>
                  <p className="mt-1 text-xl font-bold">{value}</p>
                </div>
              ))}
            </div>
          )}
          <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500 dark:bg-white/5">
            Donor commitments are contingent coverage until the blood service records the actual donation. Blood received is the clinically fulfilled quantity.
          </div>
          {!responses.data?.length && (
            <p className="py-8 text-center text-sm text-slate-500">
              No active donor responses yet.
            </p>
          )}
          {(responses.data ?? []).map((r) => (
            <div
              key={r.response_id}
              className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <div className="flex items-center gap-2">
                  <Badge tone={r.status === 'confirmed' ? 'success' : 'info'}>{r.status}</Badge>
                  <b>{r.donor_name}</b>
                  <span className="text-xs text-slate-500">
                    {r.donor_blood_group} · {r.donor_city ?? '—'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {new Date(r.responded_at).toLocaleString()}
                  {r.status === 'confirmed' && r.donor_phone ? ' · ' + r.donor_phone : ''}
                </p>
              </div>
              {r.status === 'queued' && (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    loading={confirm.isPending}
                    onClick={() => confirm.mutate(r.response_id)}
                  >
                    Confirm
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={decline.isPending}
                    onClick={() => decline.mutate(r.response_id)}
                  >
                    Decline
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
