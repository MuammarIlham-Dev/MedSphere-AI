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
import {
  useCreateTransplantSchedule,
  useGrantDonorConsent,
  useOrganDonors,
  useOrganMatches,
  useOrganStats,
  useRegisterDonor,
  useRegisterRecipient,
  useReviewMatch,
  useRunMatching,
  useTransplantSchedules,
  useUpdateTransplantSchedule,
} from '@/hooks/queries/useOrganQueries';
import { useAuthStore } from '@/stores/authStore';
import { BLOOD_GROUPS, ORGAN_TYPES, URGENCY_LEVELS, type OrganMatch } from '@/types';
import { formatDateTime } from '@/lib/utils';

const donorSchema = z.object({
  blood_group: z.enum(['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+']),
  organs: z.array(z.string()).min(1, 'Select at least one organ'),
  age: z.coerce.number().min(0).max(120).optional(),
  city: z.string().optional(),
  medical_eligibility: z.string().optional(),
});
const recipientSchema = z.object({
  blood_group: z.enum(['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+']),
  organ_needed: z.enum(['kidney', 'liver', 'heart', 'lung', 'pancreas', 'cornea', 'bone_marrow']),
  urgency: z.enum(['low', 'standard', 'high', 'critical']),
  age: z.coerce.number().min(0).max(120).optional(),
  city: z.string().optional(),
  diagnosis: z.string().optional(),
});

const scoreTone = (s: number) => (s >= 75 ? 'success' : s >= 50 ? 'warning' : 'danger');

export default function OrganDashboard() {
  const { hasRole } = useAuthStore();
  const coordinator = hasRole('organ_authority', 'hospital', 'admin', 'super_admin');
  const canGrantConsent = hasRole('organ_authority', 'admin', 'super_admin');
  const [tab, setTab] = useState<'matches' | 'registry' | 'schedules' | 'donor' | 'recipient'>(coordinator ? 'matches' : 'donor');
  const [statusFilter, setStatusFilter] = useState('proposed');
  const [reviewing, setReviewing] = useState<OrganMatch | null>(null);
  const [schedulingMatch, setSchedulingMatch] = useState<OrganMatch | null>(null);
  const [scheduleHospitalId, setScheduleHospitalId] = useState('');
  const [scheduleDateTime, setScheduleDateTime] = useState('');
  const [notes, setNotes] = useState('');

  const { data: matches, isLoading } = useOrganMatches(coordinator ? statusFilter : undefined);
  const { data: stats } = useOrganStats();
  const { data: donors } = useOrganDonors(coordinator);
  const { data: schedules } = useTransplantSchedules(coordinator);
  const review = useReviewMatch();
  const runMatching = useRunMatching();
  const grantConsent = useGrantDonorConsent();
  const createSchedule = useCreateTransplantSchedule();
  const updateSchedule = useUpdateTransplantSchedule();
  const registerDonor = useRegisterDonor();
  const registerRecipient = useRegisterRecipient();

  const donorForm = useForm<z.infer<typeof donorSchema>>({ resolver: zodResolver(donorSchema), defaultValues: { organs: [] } });
  const recipientForm = useForm<z.infer<typeof recipientSchema>>({ resolver: zodResolver(recipientSchema), defaultValues: { urgency: 'standard' as const } });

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
        ] : []),
        { id: 'donor' as const, label: 'Register donor' },
        { id: 'recipient' as const, label: 'Register recipient' },
      ]} active={tab} onChange={setTab} />

      {tab === 'matches' && coordinator && (
        <Card className="mt-6">
          <CardHeader title="Proposed matches" subtitle="Ranked by explainable compatibility score (blood 40 · HLA ≤36 · proximity ≤12 · priority ≤12)"
            action={
              <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
                {['proposed', 'under_review', 'accepted', 'rejected', 'transplanted'].map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            } />
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {isLoading && <li className="p-5"><Skeleton className="h-14 w-full" /></li>}
            {(matches ?? []).map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                <div>
                  <p className="text-sm font-medium capitalize">{m.organ.replace('_', ' ')} — {m.donor_name ?? 'Donor'} → {m.recipient_name ?? 'Recipient'}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                    <Badge tone={m.blood_compatible ? 'success' : 'danger'}>Blood {m.blood_compatible ? 'compatible' : 'incompatible'}</Badge>
                    <Badge tone="info">HLA {m.hla_score}/36</Badge>
                    {m.distance_km != null && <Badge>{m.distance_km} km</Badge>}
                    {m.recipient_priority != null && <Badge tone="warning">Priority {m.recipient_priority}</Badge>}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Badge tone={scoreTone(m.compatibility_score)} className="px-3 py-1 text-sm">Score {m.compatibility_score}/100</Badge>
                  {m.status === 'proposed' && <Button size="sm" variant="secondary" onClick={() => { setReviewing(m); setNotes(''); }}>Review</Button>}
                  {m.status === 'accepted' && (
                    <Button size="sm" variant="primary" onClick={() => { setSchedulingMatch(m); setScheduleHospitalId(''); setScheduleDateTime(''); }}>
                      <IoCalendarOutline className="mr-1.5 h-4 w-4" /> Schedule transplant
                    </Button>
                  )}
                </div>
              </li>
            ))}
            {!isLoading && (matches ?? []).length === 0 && (
              <li className="p-5"><EmptyState title="No matches in this state"
                hint="Run the matching engine from the Donor Registry tab after verifying donor consent." /></li>
            )}
          </ul>
        </Card>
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
            registerDonor.mutate(v as any, { onSuccess: () => donorForm.reset() }))}>
            <Select label="Blood group" error={donorForm.formState.errors.blood_group?.message as string} {...donorForm.register('blood_group' as any)}>
              <option value="">Select…</option>{BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b}</option>)}
            </Select>
            <div>
              <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">Organs to donate</p>
              <div className="flex flex-wrap gap-2">
                {ORGAN_TYPES.map((o) => (
                  <label key={o} className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-sm capitalize dark:border-white/10">
                    <input type="checkbox" value={o} {...donorForm.register('organs' as any)} className="accent-brand-600" />
                    {o.replace('_', ' ')}
                  </label>
                ))}
              </div>
              {donorForm.formState.errors.organs && <p role="alert" className="mt-1 text-xs text-danger">{donorForm.formState.errors.organs.message}</p>}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Age" type="number" {...donorForm.register('age' as any)} />
              <Input label="City" {...donorForm.register('city' as any)} />
            </div>
            <Input label="Medical eligibility notes" {...donorForm.register('medical_eligibility' as any)} />
            <p className="rounded-xl bg-surface-muted p-3 text-xs text-slate-500 dark:bg-surface-dark-muted dark:text-slate-400">
              Consent documentation must be uploaded after registration. Donation proceeds only with verified legal consent and clinical review.
            </p>
            <Button type="submit" loading={registerDonor.isPending}>Register as donor</Button>
          </form>
        </Card>
      )}

      {tab === 'recipient' && (
        <Card className="mt-6 max-w-xl p-6">
          <form className="space-y-4" onSubmit={recipientForm.handleSubmit((v) =>
            registerRecipient.mutate(v as never, { onSuccess: () => recipientForm.reset() }))}>
            <div className="grid grid-cols-2 gap-3">
              <Select label="Blood group" {...recipientForm.register('blood_group' as any)}>
                <option value="">Select…</option>{BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b}</option>)}
              </Select>
              <Select label="Organ needed" {...recipientForm.register('organ_needed' as any)}>
                {ORGAN_TYPES.map((o) => <option key={o} value={o} className="capitalize">{o.replace('_', ' ')}</option>)}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Select label="Medical urgency" {...recipientForm.register('urgency' as any)}>
                {URGENCY_LEVELS.map((u) => <option key={u} value={u} className="capitalize">{u}</option>)}
              </Select>
              <Input label="Age" type="number" {...recipientForm.register('age' as any)} />
            </div>
            <Input label="City" {...recipientForm.register('city' as any)} />
            <Input label="Diagnosis (clinical summary)" {...recipientForm.register('diagnosis' as any)} />
            <Button type="submit" loading={registerRecipient.isPending}>Add to waiting list</Button>
          </form>
        </Card>
      )}

      <Modal open={!!reviewing} onClose={() => setReviewing(null)} title="Coordinator review">
        <p className="text-sm text-slate-500">
          Score {reviewing?.compatibility_score}/100 for {reviewing?.organ.replace('_', ' ')}. This decision is recorded
          in the immutable audit trail with your identity.
        </p>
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

      <Modal open={!!schedulingMatch} onClose={() => setSchedulingMatch(null)} title="Schedule transplant surgery">
        <div className="space-y-4">
          <Input
            label="Hospital UUID"
            placeholder="Recipient hospital UUID"
            value={scheduleHospitalId}
            onChange={(e) => setScheduleHospitalId(e.target.value)}
          />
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
              disabled={!scheduleHospitalId || !scheduleDateTime}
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
