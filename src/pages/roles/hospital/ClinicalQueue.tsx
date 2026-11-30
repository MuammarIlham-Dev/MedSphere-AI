import { useId, useMemo, useState } from 'react';
import { PageHeader, KpiCard, EmptyState, Skeleton } from '@/components/ui/KpiCard';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { PageTransition } from '@/components/transitions/PageTransition';
import { useAuthStore } from '@/stores/authStore';
import { useMyHospital } from '@/hooks/queries/useHospitalQueries';
import {
  useHospitalAppointmentQueue,
  useHospitalCheckIn,
  useHospitalConfirmAppointment,
  useHospitalNoShow,
  useWalkInTriageAppointment,
} from '@/hooks/queries/useHospitalClinical';
import { useHospitalClinicians } from '@/hooks/queries/useHospitalOperations';

const statuses = ['all', 'booked', 'confirmed', 'checked_in', 'in_progress', 'completed', 'no_show', 'cancelled'];
const statusTone = (s: string) =>
  s === 'completed'
    ? 'success'
    : s === 'cancelled' || s === 'no_show'
      ? 'danger'
      : s === 'checked_in' || s === 'in_progress'
        ? 'brand'
        : 'info';

const ESI_LEVELS = [
  { level: 1, label: 'ESI 1 — Resuscitation (Immediate life-saving)' },
  { level: 2, label: 'ESI 2 — Emergent (High risk / severe distress)' },
  { level: 3, label: 'ESI 3 — Urgent (Multiple resources)' },
  { level: 4, label: 'ESI 4 — Less Urgent (One resource)' },
  { level: 5, label: 'ESI 5 — Non-Urgent (Walk-in primary)' },
];

export default function ClinicalQueue() {
  const profile = useAuthStore((s) => s.profile);
  const { data: hospital } = useMyHospital(profile?.id);
  const [status, setStatus] = useState('all');
  const [clinicOnly, setClinicOnly] = useState(true);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [patientDhi, setPatientDhi] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [acuityLevel, setAcuityLevel] = useState('3');
  const [reason, setReason] = useState('');
  const triageFormTitleId = useId();

  const queue = useHospitalAppointmentQueue(hospital?.id, !clinicOnly);
  const clinicians = useHospitalClinicians(hospital?.id);
  const confirm = useHospitalConfirmAppointment(hospital?.id);
  const checkIn = useHospitalCheckIn(hospital?.id);
  const noShow = useHospitalNoShow(hospital?.id);
  const walkInTriage = useWalkInTriageAppointment(hospital?.id);

  const items = useMemo(() => (status === 'all' ? (queue.data ?? []) : (queue.data ?? []).filter((a) => a.status === status)), [queue.data, status]);
  const counts = useMemo(() => {
    const rows = queue.data ?? [];
    return {
      total: rows.length,
      pending: rows.filter((r) => ['booked', 'confirmed'].includes(r.status)).length,
      checkedIn: rows.filter((r) => r.status === 'checked_in').length,
      active: rows.filter((r) => r.status === 'in_progress').length,
    };
  }, [queue.data]);

  const closeWalkIn = () => {
    setWalkInOpen(false);
    setPatientDhi('');
    setDoctorId('');
    setAcuityLevel('3');
    setReason('');
  };

  if (!hospital) return <EmptyState title="Hospital profile not found" hint="Complete hospital onboarding first." />;

  return (
    <PageTransition>
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <PageHeader
          title="Clinical Queue"
          subtitle={clinicOnly ? hospital.name + ' · today’s in-person appointments' : hospital.name + ' · today’s clinic and telemedicine appointments'}
        />
        <Button type="button" onClick={() => setWalkInOpen(true)}>
          Register Walk-In / ER Triage
        </Button>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Appointments today" value={counts.total} />
        <KpiCard label="Awaiting action" value={counts.pending} />
        <KpiCard label="Checked in" value={counts.checkedIn} />
        <KpiCard label="In consultation" value={counts.active} />
      </div>
      <div className="mt-6 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant={clinicOnly ? 'primary' : 'secondary'} onClick={() => setClinicOnly(true)}>Clinic only</Button>
        <Button type="button" size="sm" variant={!clinicOnly ? 'primary' : 'secondary'} onClick={() => setClinicOnly(false)}>Clinic + video</Button>
        {statuses.map((s) => (
          <Button key={s} type="button" size="sm" variant={status === s ? 'primary' : 'ghost'} onClick={() => setStatus(s)}>
            {s === 'all' ? 'All' : s.replace('_', ' ')}
          </Button>
        ))}
      </div>
      <Card className="mt-6">
        <CardHeader title="Today’s appointments" subtitle="Hospital controls are limited to confirmation, physical check-in, walk-in triage intake and no-show. Clinical progression remains with the assigned doctor." />
        <div className="divide-y divide-slate-100 dark:divide-white/5">
          {queue.isLoading && <div className="p-5"><Skeleton className="h-16 w-full" /></div>}
          {!queue.isLoading && items.length === 0 && <div className="p-5"><EmptyState title="No appointments match this view" /></div>}
          {items.map((a) => {
            const canConfirm = a.status === 'booked';
            const canCheckIn = a.type === 'clinic' && ['booked', 'confirmed'].includes(a.status);
            const canNoShow = ['confirmed', 'checked_in'].includes(a.status) && new Date(a.scheduled_at).getTime() <= Date.now();
            return (
              <div key={a.appointment_id} className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-brand-50 px-2.5 py-1 text-sm font-bold text-brand-700 dark:bg-brand-950 dark:text-brand-300">#{a.token_number}</span>
                    <p className="font-semibold text-slate-900 dark:text-white">{a.patient_name}</p>
                    <Badge tone={statusTone(a.status)}>{a.status.replace('_', ' ')}</Badge>
                    <Badge tone="neutral">{a.type}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-slate-500">Dr. {a.doctor_name} · {a.specialty ?? 'General'}</p>
                  <p className="mt-1 text-xs text-slate-400">{new Date(a.scheduled_at).toLocaleString()} · {a.reason ?? 'General consultation'}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {canConfirm && <Button type="button" size="sm" loading={confirm.isPending} onClick={() => confirm.mutate({ appointmentId: a.appointment_id })}>Confirm</Button>}
                  {canCheckIn && <Button type="button" size="sm" variant="success" loading={checkIn.isPending} onClick={() => checkIn.mutate({ appointmentId: a.appointment_id })}>Check in</Button>}
                  {canNoShow && <Button type="button" size="sm" variant="danger" loading={noShow.isPending} onClick={() => noShow.mutate({ appointmentId: a.appointment_id })}>No-show</Button>}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Modal open={walkInOpen} onClose={closeWalkIn} title="Register Walk-In / ER Triage">
        <form
          aria-labelledby={triageFormTitleId}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!patientDhi.trim() || !doctorId || !reason.trim()) return;
            walkInTriage.mutate(
              {
                patientDhi: patientDhi.trim(),
                doctorId,
                acuityLevel: Number(acuityLevel),
                reason: reason.trim(),
              },
              { onSuccess: closeWalkIn },
            );
          }}
        >
          <h3 id={triageFormTitleId} className="sr-only">Register Walk-In or Emergency Triage Patient</h3>
          <Input
            label="Patient Digital Health ID (DHI)"
            name="patient_dhi"
            value={patientDhi}
            onChange={(e) => setPatientDhi(e.target.value)}
            placeholder="e.g. DHI-100234"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
          <Select
            label="Assigned Doctor"
            name="doctor_id"
            value={doctorId}
            onChange={(e) => setDoctorId(e.target.value)}
            required
          >
            <option value="">Select affiliated clinician</option>
            {(clinicians.data ?? []).map((d) => (
              <option key={d.doctor_id} value={d.doctor_id}>
                Dr. {d.full_name} · {d.specialty ?? 'General'}
              </option>
            ))}
          </Select>
          {(clinicians.data ?? []).length === 0 && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              No verified affiliated clinicians found. Approve a doctor affiliation request in Inpatient Operations first.
            </p>
          )}
          <Select
            label="ESI Acuity Level (1-5)"
            name="acuity_level"
            value={acuityLevel}
            onChange={(e) => setAcuityLevel(e.target.value)}
            required
          >
            {ESI_LEVELS.map((esi) => (
              <option key={esi.level} value={String(esi.level)}>
                {esi.label}
              </option>
            ))}
          </Select>
          <Input
            label="Triage Reason / Chief Complaint"
            name="reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Acute chest discomfort, fever 39.2C"
            required
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={closeWalkIn}>Cancel</Button>
            <Button
              type="submit"
              loading={walkInTriage.isPending}
              disabled={!patientDhi.trim() || !doctorId || !reason.trim()}
            >
              Register Walk-In
            </Button>
          </div>
        </form>
      </Modal>
    </PageTransition>
  );
}
