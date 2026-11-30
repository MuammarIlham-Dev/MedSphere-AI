import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Tabs } from '@/components/ui/Tabs';
import { KpiCard, Skeleton, EmptyState, PageHeader } from '@/components/ui/KpiCard';
import { PageTransition } from '@/components/transitions/PageTransition';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { IoBodyOutline, IoGitCompareOutline, IoCheckmarkCircleOutline, IoHourglassOutline, IoCalendarOutline } from 'react-icons/io5';
import * as organQueries from '@/hooks/queries/useOrganQueries';
import type { OrganMatchView, OrganTransitStage, VerifiedHospitalOption } from '@/services/organ.service';
import {
  ColdIschemiaCountdown,
  HlaAlleleInput,
  HlaCrossmatchPanel,
  OrganTransplantTimeline,
  OrganWaitlistChart,
} from '@/components/organ/OrganVisuals';
import { useAuthStore } from '@/stores/authStore';
import { BLOOD_GROUPS, ORGAN_TYPES, URGENCY_LEVELS } from '@/types';
import { formatDateTime } from '@/lib/utils';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const optionalInt = (min: number, max: number, label: string) =>
  z.preprocess(
    (val) => (val === '' || val === null || val === undefined ? undefined : Number(val)),
    z.number().int().min(min, `${label} must be between ${min} and ${max}`).max(max, `${label} must be between ${min} and ${max}`).optional(),
  );

const donorSchema = z.object({
  blood_group: z.enum(['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+']),
  organs: z.array(z.string()).min(1, 'Select at least one organ'),
  age: optionalInt(0, 120, 'Age'),
  city: z.string().optional(),
  medical_eligibility: z.string().optional(),
});
const recipientSchema = z.object({
  digital_health_id: z.string().trim().min(3, 'Enter patient Digital Health ID'),
  blood_group: z.enum(['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+']),
  organ_needed: z.enum(['kidney', 'liver', 'heart', 'lung', 'pancreas', 'cornea', 'bone_marrow']),
  urgency: z.enum(['low', 'standard', 'high', 'critical']),
  hospital_id: z
    .string()
    .trim()
    .refine((v) => v === '' || UUID_RE.test(v), 'Select a verified hospital')
    .optional(),
  meld_score: optionalInt(6, 40, 'MELD score'),
  age: optionalInt(0, 120, 'Age'),
  city: z.string().optional(),
  diagnosis: z.string().optional(),
});

const TRANSIT_STAGES: Array<{ stage: OrganTransitStage; label: string }> = [
  { stage: 'team_dispatched', label: 'Team Dispatched' },
  { stage: 'procured', label: 'Procured' },
  { stage: 'in_transit', label: 'In Transit' },
  { stage: 'arrived_or', label: 'Arrived OR' },
];

const emptyHospitalsResult: { data: VerifiedHospitalOption[]; isLoading: boolean } = { data: [], isLoading: false };

function pickOrganHook<A extends unknown[], R>(
  getter: () => ((...args: A) => R) | undefined,
  fallback: (...args: A) => R,
): (...args: A) => R {
  try {
    return getter() ?? fallback;
  } catch {
    return fallback;
  }
}

const useVerifiedHospitalsSafe = pickOrganHook<[boolean], { data?: VerifiedHospitalOption[]; isLoading: boolean }>(
  () => organQueries.useVerifiedHospitals,
  () => emptyHospitalsResult,
);
const useUpdateOrganTransitSafe = pickOrganHook<[], {
  mutate: (vars: {
    matchId: string;
    stage: OrganTransitStage;
    procuredAt?: string | null;
    notes?: string | null;
  }, opts?: { onSuccess?: () => void }) => void;
  isPending: boolean;
}>(
  () => organQueries.useUpdateOrganTransit,
  () => ({ mutate: () => undefined, isPending: false }),
);

const scoreTone = (s: number) => (s >= 75 ? 'success' : s >= 50 ? 'warning' : 'danger');

export default function OrganDashboard() {
  const { hasRole } = useAuthStore();
  const coordinator = hasRole('organ_authority', 'hospital', 'admin', 'super_admin');
  const canGrantConsent = hasRole('organ_authority', 'admin', 'super_admin');
  const [tab, setTab] = useState<'matches' | 'registry' | 'schedules' | 'donor' | 'recipient'>(coordinator ? 'matches' : 'donor');
  const [statusFilter, setStatusFilter] = useState('proposed');
  const [reviewing, setReviewing] = useState<OrganMatchView | null>(null);
  const [schedulingMatch, setSchedulingMatch] = useState<OrganMatchView | null>(null);
  const [scheduleHospitalId, setScheduleHospitalId] = useState('');
  const [scheduleDateTime, setScheduleDateTime] = useState('');
  const [transitMatch, setTransitMatch] = useState<OrganMatchView | null>(null);
  const [transitStage, setTransitStage] = useState<OrganTransitStage>('team_dispatched');
  const [transitNotes, setTransitNotes] = useState('');
  const [donorHla, setDonorHla] = useState<string[]>([]);
  const [recipientHla, setRecipientHla] = useState<string[]>([]);
  const [notes, setNotes] = useState('');

  const { data: matches, isLoading } = organQueries.useOrganMatches(coordinator ? statusFilter : undefined);
  const { data: stats } = organQueries.useOrganStats();
  const { data: donors } = organQueries.useOrganDonors(coordinator);
  const { data: schedules } = organQueries.useTransplantSchedules(coordinator);
  const { data: verifiedHospitals } = useVerifiedHospitalsSafe(coordinator);
  const review = organQueries.useReviewMatch();
  const runMatching = organQueries.useRunMatching();
  const grantConsent = organQueries.useGrantDonorConsent();
  const createSchedule = organQueries.useCreateTransplantSchedule();
  const updateSchedule = organQueries.useUpdateTransplantSchedule();
  const updateTransit = useUpdateOrganTransitSafe();
  const registerDonor = organQueries.useRegisterDonor();
  const registerRecipient = organQueries.useRegisterRecipient();

  const donorForm = useForm<z.infer<typeof donorSchema>>({ resolver: zodResolver(donorSchema), defaultValues: { organs: [] } });
  const recipientForm = useForm<z.infer<typeof recipientSchema>>({
    resolver: zodResolver(recipientSchema),
    defaultValues: { urgency: 'standard' as const, hospital_id: '' },
  });

  return (
    <PageTransition>
      <PageHeader title="Organ donation & matching"
        subtitle="Coordinator-assisted compatibility scoring — clinical decisions always remain with licensed professionals" />

      {coordinator && stats && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <KpiCard label="Active donors" value={stats.donors} icon={<IoBodyOutline className="h-5 w-5" />} />
          <KpiCard label="Waiting recipients" value={stats.waiting} icon={<IoHourglassOutline className="h-5 w-5" />} />
          <KpiCard label="Proposed matches" value={stats.proposed} icon={<IoGitCompareOutline className="h-5 w-5" />} />
          <KpiCard label="Accepted" value={stats.accepted} icon={<IoCheckmarkCircleOutline className="h-5 w-5" />} />
          <KpiCard label="Transplanted" value={stats.transplanted} icon={<IoCheckmarkCircleOutline className="h-5 w-5" />} />
        </div>
      )}

      <Tabs tabs={[
        ...(coordinator ? [
          { id: 'matches' as const, label: 'Match review' },
          { id: 'registry' as const, label: 'Donor registry & engine' },
          { id: 'schedules' as const, label: 'Transplant schedules' },
          { id: 'recipient' as const, label: 'Register recipient' },
        ] : []),
        { id: 'donor' as const, label: 'Register donor' },
      ]} active={tab} onChange={setTab} />

      {tab === 'matches' && coordinator && (
        <div className="mt-6 space-y-6">
          <div className="grid gap-4 lg:grid-cols-2">
            <OrganWaitlistChart stats={stats} />
            <OrganTransplantTimeline matches={matches ?? []} />
          </div>

          <Card>
            <CardHeader title="Proposed matches" subtitle="Ranked by explainable compatibility score (blood 40 · HLA ≤36 · proximity ≤12 · priority ≤12)"
              action={
                <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
                  {['proposed', 'under_review', 'accepted', 'rejected', 'transplanted'].map((s) => <option key={s} value={s}>{s}</option>)}
                </Select>
              } />
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {isLoading && <li className="p-5"><Skeleton className="h-14 w-full" /></li>}
              {(matches ?? []).map((rawMatch) => {
                const m = rawMatch as OrganMatchView;
                return (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium capitalize">{m.organ.replace('_', ' ')} — {m.donor_name ?? 'Donor'} → {m.recipient_name ?? 'Recipient'}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                        <Badge tone={m.blood_compatible ? 'success' : 'danger'}>Blood {m.blood_compatible ? 'compatible' : 'incompatible'}</Badge>
                        <Badge tone="info">HLA {m.hla_score}/36</Badge>
                        {m.distance_km != null && <Badge>{m.distance_km} km</Badge>}
                        {m.recipient_priority != null && <Badge tone="warning">Priority {m.recipient_priority}</Badge>}
                        {m.recipient_meld_score != null && <Badge tone="danger">MELD {m.recipient_meld_score}</Badge>}
                        {m.transit_stage && m.transit_stage !== 'pending' && (
                          <Badge tone="brand">Custody: {m.transit_stage.replace('_', ' ')}</Badge>
                        )}
                        <ColdIschemiaCountdown
                          organ={m.organ}
                          procuredAt={m.procured_at}
                          limitHours={m.cold_ischemia_limit_hours}
                        />
                      </div>
                      {m.transit_notes && (
                        <p className="mt-1 text-xs text-slate-500">Custody note: {m.transit_notes}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={scoreTone(m.compatibility_score)} className="px-3 py-1 text-sm">Score {m.compatibility_score}/100</Badge>
                      {m.status === 'proposed' && <Button size="sm" variant="secondary" onClick={() => { setReviewing(m); setNotes(''); }}>Review</Button>}
                      {m.status === 'accepted' && (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setTransitMatch(m);
                              setTransitStage(m.transit_stage && m.transit_stage !== 'pending' ? m.transit_stage : 'team_dispatched');
                              setTransitNotes(m.transit_notes ?? '');
                            }}
                          >
                            Update custody
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                              setSchedulingMatch(m);
                              setScheduleHospitalId(m.recipient_hospital_id ?? '');
                              setScheduleDateTime('');
                            }}
                          >
                            <IoCalendarOutline className="mr-1.5 h-4 w-4" /> Schedule transplant
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
              {!isLoading && (matches ?? []).length === 0 && (
                <li className="p-5"><EmptyState title="No matches in this state"
                  hint="Run the matching engine from the Donor Registry tab after verifying donor consent." /></li>
              )}
            </ul>
          </Card>
        </div>
      )}

      {tab === 'registry' && coordinator && (
        <Card className="mt-6">
          <CardHeader title="Donor registry & matching engine" subtitle="Verify pending donor pledges and trigger set-based compatibility scoring" />
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {(donors ?? []).map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                <div>
                  <p className="text-sm font-medium">{d.full_name ?? 'Donor'} · <span className="font-bold text-brand-600">{d.blood_group}</span></p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Organs: {d.organs.map((o) => o.replace('_', ' ')).join(', ')} · City: {d.city ?? '—'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={d.consent === 'granted' ? 'success' : d.consent === 'pending' ? 'warning' : 'danger'}>
                    Consent: {d.consent}
                  </Badge>
                  {d.consent === 'granted' && (!d.consent_file_id || !d.medical_eligibility) && (
                    <Badge tone="warning">Eligibility/doc incomplete</Badge>
                  )}
                  {canGrantConsent && d.consent === 'pending' && (
                    <Button
                      size="sm"
                      variant="success"
                      loading={grantConsent.isPending}
                      onClick={() => grantConsent.mutate({ donorId: d.id, fileId: d.consent_file_id })}
                    >
                      Verify & grant consent
                    </Button>
                  )}
                  {d.consent === 'granted' && (
                    <Button
                      size="sm"
                      variant="primary"
                      loading={runMatching.isPending}
                      onClick={() => runMatching.mutate(d.id)}
                    >
                      Run matching engine
                    </Button>
                  )}
                </div>
              </li>
            ))}
            {(donors ?? []).length === 0 && (
              <li className="p-5"><EmptyState title="No registered donors" /></li>
            )}
          </ul>
        </Card>
      )}

      {tab === 'schedules' && coordinator && (
        <Card className="mt-6">
          <CardHeader title="Transplant surgical schedules" subtitle="Audited operating theater schedules for accepted organ matches" />
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {(schedules ?? []).map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                <div>
                  <p className="text-sm font-medium capitalize">
                    {(s.organ ?? 'Organ').replace('_', ' ')} transplant · {s.hospital_name ?? `Hospital ${s.hospital_id.slice(0, 8)}`}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Scheduled for {formatDateTime(s.scheduled_at)}
                    {s.outcome_notes ? ` · Notes: ${s.outcome_notes}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={s.status === 'completed' ? 'success' : s.status === 'cancelled' ? 'danger' : 'info'}>
                    {s.status}
                  </Badge>
                  {s.status === 'scheduled' && (
                    <>
                      <Button
                        size="sm"
                        variant="success"
                        loading={updateSchedule.isPending}
                        onClick={() => updateSchedule.mutate({ scheduleId: s.id, status: 'completed', outcomeNotes: 'Transplant completed successfully.' })}
                      >
                        Mark completed
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        loading={updateSchedule.isPending}
                        onClick={() => updateSchedule.mutate({ scheduleId: s.id, status: 'cancelled', outcomeNotes: 'Cancelled by clinical coordinator.' })}
                      >
                        Cancel
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
            {(schedules ?? []).length === 0 && (
              <li className="p-5"><EmptyState title="No transplant surgeries scheduled yet" hint="Accept a proposed organ match first, then click Schedule Transplant." /></li>
            )}
          </ul>
        </Card>
      )}

      {tab === 'donor' && (
        <Card className="mt-6 max-w-xl p-6">
          <form className="space-y-4" onSubmit={donorForm.handleSubmit((v) =>
            registerDonor.mutate(
              { ...v, organs: v.organs as Array<(typeof ORGAN_TYPES)[number]>, hla: donorHla },
              {
                onSuccess: () => {
                  donorForm.reset();
                  setDonorHla([]);
                },
              },
            ))}>
            <Select label="Blood group" error={donorForm.formState.errors.blood_group?.message} {...donorForm.register('blood_group')}>
              <option value="">Select…</option>{BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b}</option>)}
            </Select>
            <div>
              <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">Organs to donate</p>
              <div className="flex flex-wrap gap-2">
                {ORGAN_TYPES.map((o) => (
                  <label key={o} className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-sm capitalize dark:border-white/10">
                    <input type="checkbox" value={o} {...donorForm.register('organs')} className="accent-brand-600" />
                    {o.replace('_', ' ')}
                  </label>
                ))}
              </div>
              {donorForm.formState.errors.organs && <p role="alert" className="mt-1 text-xs text-danger">{donorForm.formState.errors.organs.message}</p>}
            </div>
            <HlaAlleleInput value={donorHla} onChange={setDonorHla} label="HLA alleles (optional)" />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Age" type="number" {...donorForm.register('age')} />
              <Input label="City" {...donorForm.register('city')} />
            </div>
            <Input label="Medical eligibility notes" {...donorForm.register('medical_eligibility')} />
            <p className="rounded-xl bg-surface-muted p-3 text-xs text-slate-500 dark:bg-surface-dark-muted dark:text-slate-400">
              Signed consent documentation and medical eligibility notes are required before the matching engine can run. Donation proceeds only with verified legal consent and clinical review.
            </p>
            <Button type="submit" loading={registerDonor.isPending}>Register as donor</Button>
          </form>
        </Card>
      )}

      {tab === 'recipient' && coordinator && (
        <Card className="mt-6 max-w-xl p-6">
          <form
            className="space-y-4"
            onSubmit={recipientForm.handleSubmit((v) =>
              registerRecipient.mutate(
                {
                  ...v,
                  hospital_id: v.hospital_id ? v.hospital_id : undefined,
                  hla: recipientHla,
                },
                {
                  onSuccess: () => {
                    recipientForm.reset();
                    setRecipientHla([]);
                  },
                },
              ),
            )}
          >
            <Input
              label="Patient Digital Health ID"
              placeholder="e.g. MS-123456"
              error={recipientForm.formState.errors.digital_health_id?.message}
              {...recipientForm.register('digital_health_id')}
            />
            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Blood group"
                error={recipientForm.formState.errors.blood_group?.message}
                {...recipientForm.register('blood_group')}
              >
                <option value="">Select…</option>{BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b}</option>)}
              </Select>
              <Select
                label="Organ needed"
                error={recipientForm.formState.errors.organ_needed?.message}
                {...recipientForm.register('organ_needed')}
              >
                {ORGAN_TYPES.map((o) => <option key={o} value={o} className="capitalize">{o.replace('_', ' ')}</option>)}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Medical urgency"
                error={recipientForm.formState.errors.urgency?.message}
                {...recipientForm.register('urgency')}
              >
                {URGENCY_LEVELS.map((u) => <option key={u} value={u} className="capitalize">{u}</option>)}
              </Select>
              <Input
                label="MELD score (6–40, optional)"
                type="number"
                min={6}
                max={40}
                error={recipientForm.formState.errors.meld_score?.message}
                {...recipientForm.register('meld_score')}
              />
            </div>
            <Select
              label="Transplant hospital (optional)"
              error={recipientForm.formState.errors.hospital_id?.message}
              {...recipientForm.register('hospital_id')}
            >
              <option value="">Select verified hospital…</option>
              {(verifiedHospitals ?? []).map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}{h.city ? ` (${h.city})` : ''}
                </option>
              ))}
            </Select>
            <HlaAlleleInput value={recipientHla} onChange={setRecipientHla} label="HLA alleles (optional)" />
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Age"
                type="number"
                error={recipientForm.formState.errors.age?.message}
                {...recipientForm.register('age')}
              />
              <Input
                label="City"
                error={recipientForm.formState.errors.city?.message}
                {...recipientForm.register('city')}
              />
            </div>
            <Input
              label="Diagnosis (clinical summary)"
              error={recipientForm.formState.errors.diagnosis?.message}
              {...recipientForm.register('diagnosis')}
            />
            <Button type="submit" loading={registerRecipient.isPending}>Add to waiting list</Button>
          </form>
        </Card>
      )}

      <Modal open={!!reviewing} onClose={() => setReviewing(null)} title="Coordinator review">
        <p className="text-sm text-slate-500">
          Score {reviewing?.compatibility_score}/100 for {reviewing?.organ.replace('_', ' ')}. This decision is recorded
          in the immutable audit trail with your identity.
        </p>
        {reviewing && (
          <div className="mt-4">
            <HlaCrossmatchPanel match={reviewing} />
          </div>
        )}
        <div className="mt-4">
          <Input label="Clinical review notes (required)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="danger" disabled={notes.length < 5 || review.isPending}
            onClick={() => reviewing && review.mutate({ id: reviewing.id, approve: false, notes }, { onSuccess: () => setReviewing(null) })}>
            Reject
          </Button>
          <Button variant="success" disabled={notes.length < 5 || review.isPending || !reviewing?.blood_compatible}
            onClick={() => reviewing && review.mutate({ id: reviewing.id, approve: true, notes }, {
              onSuccess: () => { setReviewing(null); setStatusFilter('accepted'); },
            })}>
            Accept & notify
          </Button>
        </div>
      </Modal>

      <Modal open={!!transitMatch} onClose={() => setTransitMatch(null)} title="Organ custody & cold ischemia transit">
        <div className="space-y-4">
          {transitMatch && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="brand" className="capitalize">{transitMatch.organ.replace('_', ' ')}</Badge>
              <ColdIschemiaCountdown
                organ={transitMatch.organ}
                procuredAt={transitMatch.procured_at}
                limitHours={transitMatch.cold_ischemia_limit_hours}
              />
            </div>
          )}
          <Select
            label="Chain-of-custody stage"
            value={transitStage}
            onChange={(e) => setTransitStage(e.target.value as OrganTransitStage)}
          >
            {TRANSIT_STAGES.map((item) => (
              <option key={item.stage} value={item.stage}>{item.label}</option>
            ))}
          </Select>
          <Input
            label="Transit & custody notes (optional)"
            placeholder="Courier team, preservation temperature, or OR arrival confirmation"
            value={transitNotes}
            onChange={(e) => setTransitNotes(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setTransitMatch(null)}>Cancel</Button>
            <Button
              type="button"
              loading={updateTransit.isPending}
              onClick={() =>
                transitMatch &&
                updateTransit.mutate(
                  {
                    matchId: transitMatch.id,
                    stage: transitStage,
                    notes: transitNotes || null,
                  },
                  { onSuccess: () => setTransitMatch(null) },
                )
              }
            >
              Update custody stage
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={!!schedulingMatch} onClose={() => setSchedulingMatch(null)} title="Schedule transplant surgery">
        <div className="space-y-4">
          <Select
            label="Transplant hospital"
            value={scheduleHospitalId}
            onChange={(e) => setScheduleHospitalId(e.target.value)}
          >
            <option value="">Select verified hospital…</option>
            {(verifiedHospitals ?? []).map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}{h.city ? ` (${h.city})` : ''}
              </option>
            ))}
          </Select>
          {scheduleHospitalId && !UUID_RE.test(scheduleHospitalId.trim()) && (
            <p role="alert" className="text-xs text-danger">Selected hospital identifier must be a valid UUID.</p>
          )}
          <Input
            label="Scheduled date & time"
            type="datetime-local"
            value={scheduleDateTime}
            onChange={(e) => setScheduleDateTime(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setSchedulingMatch(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={createSchedule.isPending}
              disabled={!UUID_RE.test(scheduleHospitalId.trim()) || !scheduleDateTime}
              onClick={() =>
                schedulingMatch &&
                createSchedule.mutate(
                  {
                    matchId: schedulingMatch.id,
                    hospitalId: scheduleHospitalId.trim(),
                    scheduledAt: new Date(scheduleDateTime).toISOString(),
                  },
                  {
                    onSuccess: () => {
                      setSchedulingMatch(null);
                      setTab('schedules');
                    },
                  },
                )
              }
            >
              Confirm schedule
            </Button>
          </div>
        </div>
      </Modal>
    </PageTransition>
  );
}
