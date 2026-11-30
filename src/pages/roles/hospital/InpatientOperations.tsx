import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader, KpiCard, EmptyState } from '@/components/ui/KpiCard';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { PageTransition } from '@/components/transitions/PageTransition';
import { formatDateTime } from '@/lib/utils';
import { useAuthStore } from '@/stores/authStore';
import { useMyHospital } from '@/hooks/queries/useHospitalQueries';
import { useHospitalAdmissions, useHospitalBedRequests, useHospitalBeds, useApproveBedRequest } from '@/hooks/queries/useBedQueries';
import {
  useHospitalClinicians,
  useRejectBedRequest,
  useAssignAdmissionDoctor,
  useTransferAdmission,
  useDischargeInpatient,
  useHospitalAffiliationRequests,
  useReviewHospitalAffiliation,
  useHospitalProcedures,
  useScheduleHospitalProcedure,
} from '@/hooks/queries/useHospitalOperations';

type Action =
  | { kind: 'reject'; requestId: string }
  | { kind: 'assign'; admissionId: string; doctorId: string | null }
  | { kind: 'transfer'; admissionId: string }
  | { kind: 'discharge'; admissionId: string }
  | { kind: 'declineAffiliation'; requestId: string };

export default function InpatientOperations() {
  const profile = useAuthStore((s) => s.profile);
  const { data: hospital } = useMyHospital(profile?.id);
  const hospitalId = hospital?.id;
  const beds = useHospitalBeds(hospitalId);
  const requests = useHospitalBedRequests(hospitalId);
  const admissions = useHospitalAdmissions(hospitalId);
  const clinicians = useHospitalClinicians(hospitalId);
  const affiliationRequests = useHospitalAffiliationRequests(hospitalId);
  const procedures = useHospitalProcedures(hospitalId);

  const approve = useApproveBedRequest(hospitalId);
  const reject = useRejectBedRequest(hospitalId);
  const assign = useAssignAdmissionDoctor(hospitalId);
  const transfer = useTransferAdmission(hospitalId);
  const discharge = useDischargeInpatient(hospitalId);
  const reviewAffiliation = useReviewHospitalAffiliation(hospitalId);
  const scheduleProcedure = useScheduleHospitalProcedure(hospitalId);

  const [action, setAction] = useState<Action | null>(null);
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [targetBedId, setTargetBedId] = useState('');

  // Structured discharge fields
  const [primaryDiagnosis, setPrimaryDiagnosis] = useState('');
  const [hospitalCourse, setHospitalCourse] = useState('');
  const [followUpInstructions, setFollowUpInstructions] = useState('');
  const [stayFeeBdt, setStayFeeBdt] = useState('');

  // OR / Procedure Scheduler fields
  const [procPatientDhi, setProcPatientDhi] = useState('');
  const [procDoctorId, setProcDoctorId] = useState('');
  const [procOtRoom, setProcOtRoom] = useState('');
  const [procName, setProcName] = useState('');
  const [procScheduledAt, setProcScheduledAt] = useState('');
  const [procNotes, setProcNotes] = useState('');
  const procedureFormHeadingId = useId();
  const dischargeNotesId = useId();
  const hospitalCourseId = useId();
  const followUpId = useId();

  const availableBeds = useMemo(() => (beds.data ?? []).filter((b) => b.status === 'available'), [beds.data]);
  const pendingRequests = useMemo(() => (requests.data ?? []).filter((r) => ['requested', 'reviewing'].includes(r.status)), [requests.data]);
  const activeAdmissions = useMemo(() => (admissions.data ?? []).filter((a) => a.status === 'admitted'), [admissions.data]);
  const cliniciansById = useMemo(() => new Map((clinicians.data ?? []).map((d) => [d.doctor_id, d])), [clinicians.data]);
  const pendingAffiliations = useMemo(() => (affiliationRequests.data ?? []).filter((r) => r.status === 'pending'), [affiliationRequests.data]);
  const patientNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of admissions.data ?? []) map.set(a.patient_id, a.patient_name_snapshot);
    return map;
  }, [admissions.data]);

  const closeAction = () => {
    setAction(null);
    setNotes('');
    setReason('');
    setTargetBedId('');
    setPrimaryDiagnosis('');
    setHospitalCourse('');
    setFollowUpInstructions('');
    setStayFeeBdt('');
  };

  if (!hospital) return <EmptyState title="Hospital profile not found" hint="Complete hospital onboarding first." />;

  const submit = () => {
    if (!action) return;
    if (action.kind === 'reject') {
      reject.mutate({ requestId: action.requestId, notes }, { onSuccess: closeAction });
    } else if (action.kind === 'declineAffiliation') {
      reviewAffiliation.mutate({ requestId: action.requestId, approve: false, notes }, { onSuccess: closeAction });
    } else if (action.kind === 'assign') {
      assign.mutate({ admissionId: action.admissionId, doctorId: action.doctorId }, { onSuccess: closeAction });
    } else if (action.kind === 'transfer') {
      if (!targetBedId || !reason.trim()) return;
      transfer.mutate({ admissionId: action.admissionId, targetBedId, reason, notes }, { onSuccess: closeAction });
    } else {
      const feeNum = stayFeeBdt.trim() === '' ? 0 : Number(stayFeeBdt);
      discharge.mutate(
        {
          admissionId: action.admissionId,
          notes,
          summary: {
            primary_diagnosis: primaryDiagnosis,
            hospital_course: hospitalCourse,
            follow_up_instructions: followUpInstructions,
          },
          stayFeeBdt: Number.isFinite(feeNum) ? Math.max(0, feeNum) : 0,
        },
        { onSuccess: closeAction },
      );
    }
  };

  const isPending =
    approve.isPending
    || reject.isPending
    || assign.isPending
    || transfer.isPending
    || discharge.isPending
    || reviewAffiliation.isPending;

  const modalTitle = action
    ? action.kind === 'reject'
      ? 'Decline bed request'
      : action.kind === 'declineAffiliation'
        ? 'Decline doctor affiliation request'
        : action.kind === 'assign'
          ? 'Assign inpatient clinician'
          : action.kind === 'transfer'
            ? 'Transfer inpatient bed'
            : 'Discharge inpatient'
    : '';

  return (
    <PageTransition>
      <PageHeader title="Inpatient Operations" subtitle={hospital.name + ' · admissions, privileging, OR/OT scheduling, transfers and discharge'} />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Active admissions" value={activeAdmissions.length} />
        <KpiCard label="Pending bed requests" value={pendingRequests.length} />
        <KpiCard label="Pending doctor requests" value={pendingAffiliations.length} />
        <KpiCard label="Scheduled procedures" value={(procedures.data ?? []).filter((p) => p.status === 'scheduled').length} />
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        <Link to="/app/hospital/beds"><Button variant="secondary" size="sm">Manage inventory</Button></Link>
        <Link to="/app/hospital"><Button variant="ghost" size="sm">Hospital overview</Button></Link>
      </div>

      <Card className="mt-6">
        <CardHeader
          title={`Pending Doctor Affiliation Requests (${pendingAffiliations.length})`}
          subtitle="Approve verified doctors onto your hospital roster without resetting their MedSphere verification."
        />
        <div>
          {pendingAffiliations.map((req) => (
            <div key={req.id} className="flex flex-col gap-3 border-b border-slate-100 p-5 last:border-b-0 dark:border-white/5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {req.doctor?.specialty ?? 'Specialist'} · License {req.doctor?.license_no ?? 'Pending'}
                  </p>
                  <Badge tone={req.doctor?.verification === 'verified' ? 'success' : 'warning'}>
                    {req.doctor?.verification ?? 'pending'}
                  </Badge>
                  <Badge tone="info">{req.doctor?.experience_years ?? 0} yrs exp</Badge>
                </div>
                {req.notes && <p className="mt-1 text-sm text-slate-500">{req.notes}</p>}
                <p className="mt-1 text-xs text-slate-400">Requested {formatDateTime(req.created_at)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="success"
                  loading={reviewAffiliation.isPending}
                  onClick={() => reviewAffiliation.mutate({ requestId: req.id, approve: true })}
                >
                  Approve affiliation
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  onClick={() => setAction({ kind: 'declineAffiliation', requestId: req.id })}
                >
                  Decline
                </Button>
              </div>
            </div>
          ))}
          {pendingAffiliations.length === 0 && (
            <EmptyState title="No pending affiliation requests" hint="Doctors can request hospital privileges from their profile settings." />
          )}
        </div>
      </Card>

      <Card className="mt-6">
        <CardHeader title="Pending bed requests" subtitle="Approve or decline independently from doctor booking." />
        <div>
          {pendingRequests.map((r) => (
            <div key={r.id} className="flex flex-col gap-3 border-b border-slate-100 p-5 last:border-b-0 dark:border-white/5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-slate-900 dark:text-white">{r.patient_name_snapshot}</p>
                  {r.is_emergency && <Badge tone="danger">Emergency</Badge>}
                  <Badge tone={r.status === 'reviewing' ? 'warning' : 'info'}>{r.status}</Badge>
                </div>
                <p className="mt-1 text-sm text-slate-500">{r.category} · {r.reason}</p>
                <p className="mt-1 text-xs text-slate-400">Requested {new Date(r.requested_from).toLocaleString()}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" loading={approve.isPending} onClick={() => approve.mutate({ requestId: r.id })}>Approve & reserve</Button>
                <Button type="button" size="sm" variant="danger" onClick={() => setAction({ kind: 'reject', requestId: r.id })}>Decline</Button>
              </div>
            </div>
          ))}
          {pendingRequests.length === 0 && <EmptyState title="No pending bed requests" hint="New independent bed requests will appear here." />}
        </div>
      </Card>

      <Card className="mt-6">
        <CardHeader title="Active inpatient stays" subtitle="Assign a verified hospital clinician, move beds atomically, or discharge with a structured summary." />
        <div>
          {activeAdmissions.map((a) => {
            const currentDoctor = a.doctor_id ? cliniciansById.get(a.doctor_id) : undefined;
            return (
              <div key={a.id} className="border-b border-slate-100 p-5 last:border-b-0 dark:border-white/5">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-white">{a.patient_name_snapshot}</p>
                    <p className="mt-1 text-sm text-slate-500">{a.admission_reason}</p>
                    <div className="mt-2 flex flex-wrap gap-2 text-xs">
                      <Badge tone="info">Bed {a.bed_id ? a.bed_id.slice(0, 8) : 'Unassigned'}</Badge>
                      {currentDoctor ? <Badge tone="success">Dr. {currentDoctor.full_name}</Badge> : <Badge tone="warning">No clinician assigned</Badge>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="secondary" onClick={() => setAction({ kind: 'assign', admissionId: a.id, doctorId: a.doctor_id ?? null })}>Assign clinician</Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setAction({ kind: 'transfer', admissionId: a.id })}>Transfer bed</Button>
                    <Button type="button" size="sm" variant="danger" onClick={() => setAction({ kind: 'discharge', admissionId: a.id })}>Discharge</Button>
                  </div>
                </div>
              </div>
            );
          })}
          {activeAdmissions.length === 0 && <EmptyState title="No active inpatient stays" hint="Approved bed reservations can be admitted from Bed Management." />}
        </div>
      </Card>

      <Card className="mt-6">
        <CardHeader
          title="OR / Procedure Scheduler"
          subtitle={`Operating theaters available: ${hospital.ot_count}. Schedule surgical or invasive procedures by Patient DHI.`}
        />
        <div className="grid gap-6 p-5 lg:grid-cols-2">
          <form
            aria-labelledby={procedureFormHeadingId}
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!procPatientDhi.trim() || !procOtRoom.trim() || !procName.trim() || !procScheduledAt) return;
              scheduleProcedure.mutate(
                {
                  patientDhi: procPatientDhi.trim(),
                  doctorId: procDoctorId || null,
                  otRoom: procOtRoom.trim(),
                  procedureName: procName.trim(),
                  scheduledAt: new Date(procScheduledAt).toISOString(),
                  notes: procNotes.trim() || undefined,
                },
                {
                  onSuccess: () => {
                    setProcPatientDhi('');
                    setProcDoctorId('');
                    setProcOtRoom('');
                    setProcName('');
                    setProcScheduledAt('');
                    setProcNotes('');
                  },
                },
              );
            }}
          >
            <h3 id={procedureFormHeadingId} className="text-sm font-semibold text-slate-900 dark:text-white">
              Schedule Operating Room / Procedure
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Patient DHI"
                value={procPatientDhi}
                onChange={(e) => setProcPatientDhi(e.target.value)}
                placeholder="e.g. DHI-100234"
                autoComplete="off"
                spellCheck={false}
                required
              />
              <Input
                label="OT / Procedure Room"
                value={procOtRoom}
                onChange={(e) => setProcOtRoom(e.target.value)}
                placeholder="e.g. OT-1"
                required
              />
            </div>
            <Input
              label="Procedure Name"
              value={procName}
              onChange={(e) => setProcName(e.target.value)}
              placeholder="e.g. Laparoscopic Appendectomy"
              required
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="Lead Surgeon / Clinician"
                value={procDoctorId}
                onChange={(e) => setProcDoctorId(e.target.value)}
              >
                <option value="">Unassigned / on-call</option>
                {(clinicians.data ?? []).map((d) => (
                  <option key={d.doctor_id} value={d.doctor_id}>
                    Dr. {d.full_name} · {d.specialty ?? 'General'}
                  </option>
                ))}
              </Select>
              <Input
                label="Scheduled Date & Time"
                type="datetime-local"
                value={procScheduledAt}
                onChange={(e) => setProcScheduledAt(e.target.value)}
                required
              />
            </div>
            <Input
              label="Preparation Notes (optional)"
              value={procNotes}
              onChange={(e) => setProcNotes(e.target.value)}
              placeholder="NPO after midnight, blood crossmatch ready"
            />
            <Button
              type="submit"
              loading={scheduleProcedure.isPending}
              disabled={!procPatientDhi.trim() || !procOtRoom.trim() || !procName.trim() || !procScheduledAt}
            >
              Schedule Procedure
            </Button>
          </form>

          <div>
            <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Upcoming & Recent Procedures</h3>
            <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 dark:divide-white/5 dark:border-white/10">
              {(procedures.data ?? []).map((proc) => {
                const doc = proc.doctor_id ? cliniciansById.get(proc.doctor_id) : undefined;
                const patName = patientNameById.get(proc.patient_id) ?? `Patient ${proc.patient_id.slice(0, 8)}`;
                return (
                  <div key={proc.id} className="p-3.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-slate-900 dark:text-white">{proc.procedure_name}</p>
                      <div className="flex items-center gap-1.5">
                        <Badge tone="brand">{proc.ot_room}</Badge>
                        <Badge tone={proc.status === 'completed' ? 'success' : proc.status === 'cancelled' ? 'danger' : 'info'}>
                          {proc.status.replace('_', ' ')}
                        </Badge>
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {patName} · {doc ? `Dr. ${doc.full_name}` : 'Clinician TBD'} · {formatDateTime(proc.scheduled_at)}
                    </p>
                    {proc.notes && <p className="mt-1 text-xs text-slate-400">{proc.notes}</p>}
                  </div>
                );
              })}
              {(procedures.data ?? []).length === 0 && (
                <div className="p-4">
                  <EmptyState title="No procedures scheduled" hint="Use the scheduler to book an operating theater slot." />
                </div>
              )}
            </div>
          </div>
        </div>
      </Card>

      <Modal open={!!action} onClose={closeAction} title={modalTitle} wide={action?.kind === 'discharge'}>
        {action && (
          <div className="space-y-4">
            <p className="text-sm text-slate-500">
              The server re-checks hospital ownership and current record state before committing.
            </p>

            {action.kind === 'assign' && (
              <Select
                label="Clinician"
                value={action.doctorId ?? ''}
                onChange={(e) => setAction({ ...action, doctorId: e.target.value || null })}
              >
                <option value="">Unassigned</option>
                {(clinicians.data ?? []).map((d) => (
                  <option key={d.doctor_id} value={d.doctor_id}>
                    Dr. {d.full_name} · {d.specialty ?? 'General'}
                  </option>
                ))}
              </Select>
            )}

            {action.kind === 'transfer' && (
              <>
                <Select label="Target available bed" value={targetBedId} onChange={(e) => setTargetBedId(e.target.value)}>
                  <option value="">Select a bed</option>
                  {availableBeds.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.ward_name} · {b.bed_number} · {b.category}
                    </option>
                  ))}
                </Select>
                <Input
                  label="Transfer reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Higher level of monitoring required"
                />
              </>
            )}

            {action.kind === 'discharge' && (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    label="Primary Diagnosis"
                    value={primaryDiagnosis}
                    onChange={(e) => setPrimaryDiagnosis(e.target.value)}
                    placeholder="e.g. Community-acquired pneumonia (resolved)"
                  />
                  <Input
                    label="Stay Fee (BDT)"
                    type="number"
                    min="0"
                    step="0.01"
                    value={stayFeeBdt}
                    onChange={(e) => setStayFeeBdt(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div>
                  <label htmlFor={hospitalCourseId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Hospital Course
                  </label>
                  <textarea
                    id={hospitalCourseId}
                    value={hospitalCourse}
                    onChange={(e) => setHospitalCourse(e.target.value)}
                    rows={3}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-surface px-3.5 py-2.5 text-sm text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
                    placeholder="Summary of inpatient treatment, procedures, and clinical stabilization..."
                  />
                </div>
                <div>
                  <label htmlFor={followUpId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Follow-up Instructions
                  </label>
                  <textarea
                    id={followUpId}
                    value={followUpInstructions}
                    onChange={(e) => setFollowUpInstructions(e.target.value)}
                    rows={2}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-surface px-3.5 py-2.5 text-sm text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
                    placeholder="Outpatient clinic follow-up in 7 days, discharge medications, red-flag return signs..."
                  />
                </div>
              </div>
            )}

            {action.kind !== 'assign' && (
              <div>
                <label htmlFor={dischargeNotesId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  {action.kind === 'reject' || action.kind === 'declineAffiliation'
                    ? 'Review note'
                    : action.kind === 'discharge'
                      ? 'Discharge note'
                      : 'Additional note'}
                </label>
                <textarea
                  id={dischargeNotesId}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-surface px-3.5 py-2.5 text-sm text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
                  placeholder="Record the operational note that should remain with the workflow."
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={closeAction}>Cancel</Button>
              <Button
                type="button"
                variant={action.kind === 'reject' || action.kind === 'declineAffiliation' || action.kind === 'discharge' ? 'danger' : 'primary'}
                loading={isPending}
                disabled={action.kind === 'transfer' && (!reason.trim() || !targetBedId)}
                onClick={submit}
              >
                {action.kind === 'reject'
                  ? 'Decline request'
                  : action.kind === 'declineAffiliation'
                    ? 'Decline affiliation'
                    : action.kind === 'assign'
                      ? 'Save assignment'
                      : action.kind === 'transfer'
                        ? 'Transfer bed'
                        : 'Confirm discharge'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </PageTransition>
  );
}
