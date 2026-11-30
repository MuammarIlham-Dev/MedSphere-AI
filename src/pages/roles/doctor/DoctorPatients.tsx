import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { PageHeader, EmptyState, Skeleton } from '@/components/ui/KpiCard';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input, Select } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { PageTransition } from '@/components/transitions/PageTransition';
import { PatientEhrModal } from '@/components/ehr/PatientEhrModal';
import { useAuthStore } from '@/stores/authStore';
import {
  useAddInpatientCareEntry,
  useCreateInpatientLabOrder,
  useDoctorDischargeInpatient,
  useDoctorInpatientAdmissions,
  useInpatientCareEntries,
  useMyDoctor,
} from '@/hooks/queries/useDoctorQueries';
import { useDoctorRefillRequests, useRespondPrescriptionRefill } from '@/hooks/queries/useEhrQueries';
import { ehrService } from '@/services/ehr.service';
import type { DoctorInpatientAdmissionRow } from '@/services/doctor.service';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import type { InpatientCareEntry, Urgency } from '@/types';
import { IoPeopleOutline, IoSearchOutline, IoChatbubblesOutline } from 'react-icons/io5';

interface PatientRow {
  patient_id: string;
  patient_name: string;
  last_seen: string;
  visits: number;
  active_status: string;
  appointment_id: string;
  type: string;
  reason: string | null;
}

const VITAL_FIELDS: Array<{ key: string; label: string; placeholder: string }> = [
  { key: 'temperature_c', label: 'Temp (°C)', placeholder: '37.2' },
  { key: 'heart_rate_bpm', label: 'HR (bpm)', placeholder: '78' },
  { key: 'systolic_bp_mmhg', label: 'Systolic BP', placeholder: '120' },
  { key: 'diastolic_bp_mmhg', label: 'Diastolic BP', placeholder: '80' },
  { key: 'oxygen_saturation_pct', label: 'SpO₂ (%)', placeholder: '98' },
  { key: 'respiratory_rate_bpm', label: 'RR (rpm)', placeholder: '16' },
];

const ENTRY_TYPE_LABELS: Record<InpatientCareEntry['entry_type'], string> = {
  round_note: 'Round Note',
  vitals: 'Vitals',
  mar: 'MAR (Medication)',
  nursing_note: 'Nursing Note',
};

const MAR_TONE = (status: string | null) =>
  status === 'given' ? 'success' : status === 'refused' ? 'danger' : status === 'held' ? 'warning' : 'info';

export default function DoctorPatients() {
  const profile = useAuthStore((s) => s.profile);
  const { data: doctor, isLoading: doctorLoading } = useMyDoctor(profile?.id);
  const verifiedDoctor = !!doctor?.id && doctor.verification === 'verified';

  const [query, setQuery] = useState('');
  const [ehrPatient, setEhrPatient] = useState<PatientRow | null>(null);

  // Inpatient modals state
  const [careAdmission, setCareAdmission] = useState<DoctorInpatientAdmissionRow | null>(null);
  const [entryType, setEntryType] = useState<InpatientCareEntry['entry_type']>('round_note');
  const [vitals, setVitals] = useState<Record<string, string>>({});
  const [medicationName, setMedicationName] = useState('');
  const [dose, setDose] = useState('');
  const [marStatus, setMarStatus] = useState<'given' | 'held' | 'refused' | 'scheduled'>('given');
  const [careNotes, setCareNotes] = useState('');

  const [labAdmission, setLabAdmission] = useState<DoctorInpatientAdmissionRow | null>(null);
  const [labId, setLabId] = useState('');
  const [labPriority, setLabPriority] = useState<Urgency>('standard');
  const [selectedTests, setSelectedTests] = useState<string[]>([]);
  const [testSearch, setTestSearch] = useState('');

  const [dischargeAdmission, setDischargeAdmission] = useState<DoctorInpatientAdmissionRow | null>(null);
  const [primaryDiagnosis, setPrimaryDiagnosis] = useState('');
  const [hospitalCourse, setHospitalCourse] = useState('');
  const [followUpInstructions, setFollowUpInstructions] = useState('');
  const [stayFeeBdt, setStayFeeBdt] = useState('');
  const [dischargeNotes, setDischargeNotes] = useState('');

  const careNotesId = useId();
  const careFormHeadingId = useId();
  const labFormHeadingId = useId();
  const dischargeFormHeadingId = useId();
  const courseId = useId();
  const followUpId = useId();
  const dischargeNotesId = useId();

  const refills = useDoctorRefillRequests(verifiedDoctor);
  const respondRefill = useRespondPrescriptionRefill();
  const inpatientAdmissions = useDoctorInpatientAdmissions(verifiedDoctor);
  const careEntries = useInpatientCareEntries(careAdmission?.admission_id);
  const addCareEntry = useAddInpatientCareEntry();
  const createInpatientLab = useCreateInpatientLabOrder();
  const doctorDischarge = useDoctorDischargeInpatient();

  const laboratories = useQuery({
    queryKey: ['clinical-laboratories'],
    queryFn: ehrService.laboratories,
    enabled: !!labAdmission,
  });

  const labTests = useQuery({
    queryKey: ['clinical-lab-tests'],
    queryFn: ehrService.labTests,
    enabled: !!labAdmission,
  });

  const patients = useQuery({
    queryKey: ['doctor-patients', doctor?.id],
    queryFn: (): Promise<PatientRow[]> =>
      unwrap<PatientRow[]>(
        supabase.rpc('get_doctor_patients', { p_doctor_id: doctor!.id }),
      ),
    enabled: verifiedDoctor,
  });

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return patients.data ?? [];
    return (patients.data ?? []).filter((p) =>
      p.patient_name.toLowerCase().includes(needle) ||
      p.reason?.toLowerCase().includes(needle) ||
      p.active_status.toLowerCase().includes(needle),
    );
  }, [patients.data, query]);

  const filteredTests = useMemo(() => {
    const needle = testSearch.trim().toLowerCase();
    const list = labTests.data ?? [];
    if (!needle) return list;
    return list.filter((t) =>
      t.name.toLowerCase().includes(needle) ||
      t.code.toLowerCase().includes(needle) ||
      (t.category ?? '').toLowerCase().includes(needle),
    );
  }, [labTests.data, testSearch]);

  const resetCareForm = () => {
    setEntryType('round_note');
    setVitals({});
    setMedicationName('');
    setDose('');
    setMarStatus('given');
    setCareNotes('');
  };

  const closeCareModal = () => {
    setCareAdmission(null);
    resetCareForm();
  };

  const closeLabModal = () => {
    setLabAdmission(null);
    setLabId('');
    setLabPriority('standard');
    setSelectedTests([]);
    setTestSearch('');
  };

  const closeDischargeModal = () => {
    setDischargeAdmission(null);
    setPrimaryDiagnosis('');
    setHospitalCourse('');
    setFollowUpInstructions('');
    setStayFeeBdt('');
    setDischargeNotes('');
  };

  if (doctorLoading) return <Skeleton className="h-40" />;
  if (!doctor || doctor.verification !== 'verified') {
    return <EmptyState title="Doctor verification required" hint="Patient workspace becomes available after your doctor profile is verified." />;
  }

  const pendingRefills = (refills.data ?? []).filter((r) => r.status === 'requested');
  const admittedRows = inpatientAdmissions.data ?? [];

  return (
    <PageTransition>
      <PageHeader
        title="Patients"
        subtitle="Outpatient appointments and assigned inpatient stays. Clinical details remain behind the EHR access boundary."
      />

      {pendingRefills.length > 0 && (
        <Card className="mb-6 border-amber-200 dark:border-amber-900/60">
          <CardHeader
            title={`Prescription refill requests (${pendingRefills.length})`}
            subtitle="Approve to issue a renewed active prescription directly to the patient's records"
          />
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {pendingRefills.map((req) => (
              <div key={req.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">{req.patient_name ?? 'Patient'}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Medicines: {req.medicines?.length ? req.medicines.join(', ') : 'Original prescription items'}
                  </p>
                  {req.patient_note && <p className="mt-1 text-xs text-slate-400">Note: {req.patient_note}</p>}
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="success"
                    loading={respondRefill.isPending}
                    onClick={() => respondRefill.mutate({ refillId: req.id, approve: true })}
                  >
                    Approve refill
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    loading={respondRefill.isPending}
                    onClick={() => respondRefill.mutate({ refillId: req.id, approve: false, note: 'Please book a follow-up evaluation before refilling.' })}
                  >
                    Decline
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card className="mb-6">
        <CardHeader
          title={`Admitted Inpatients (Rounds & MAR) (${admittedRows.length})`}
          subtitle="Log daily ward rounds, vitals, medication administration records (MAR), inpatient lab orders, and structured discharge summaries."
        />
        <div className="divide-y divide-slate-100 dark:divide-white/5">
          {inpatientAdmissions.isLoading && <div className="p-5"><Skeleton className="h-16 w-full" /></div>}
          {!inpatientAdmissions.isLoading && admittedRows.length === 0 && (
            <div className="p-5">
              <EmptyState
                title="No assigned admitted inpatients"
                hint="When an affiliated hospital assigns an inpatient stay to you, you can conduct rounds, record MAR entries, order inpatient labs, and discharge here."
              />
            </div>
          )}
          {admittedRows.map((adm) => (
            <div key={adm.admission_id} className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-slate-900 dark:text-white">{adm.patient_name}</p>
                  <Badge tone={adm.status === 'admitted' ? 'brand' : 'info'}>{adm.status}</Badge>
                  {adm.bed_category && <Badge tone="neutral">{adm.bed_category}</Badge>}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {adm.hospital_name}
                  {adm.ward_name || adm.bed_number ? ` · ${adm.ward_name ?? 'Ward'} ${adm.bed_number ?? ''}` : ''}
                  {' · Admitted ' + formatDateTime(adm.admitted_at)}
                </p>
                <p className="mt-1 text-xs text-slate-400">{adm.admission_reason}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setCareAdmission(adm)}
                >
                  Rounds & MAR
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={adm.status !== 'admitted'}
                  onClick={() => setLabAdmission(adm)}
                >
                  Order Inpatient Lab
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  disabled={adm.status !== 'admitted'}
                  onClick={() => setDischargeAdmission(adm)}
                >
                  Discharge
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader
          title={String(patients.data?.length ?? 0) + ' patients'}
          subtitle="Derived from your appointment history, not a manually maintained contact list."
          action={
            <div className="relative w-full sm:w-64">
              <IoSearchOutline className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search patients"
                className="w-full rounded-xl border border-slate-300 bg-surface py-2 pl-9 pr-3 text-sm dark:border-white/15 dark:bg-surface-dark-muted"
                aria-label="Search patients"
              />
            </div>
          }
        />
        <div className="divide-y divide-slate-100 dark:divide-white/5">
          {patients.isLoading && <div className="p-5"><Skeleton className="h-16 w-full" /></div>}
          {!patients.isLoading && filtered.length === 0 && (
            <div className="p-5"><EmptyState title={query ? 'No matching patients' : 'No patients yet'} hint="Patients appear here after they book an appointment with you." /></div>
          )}
          {filtered.map((patient) => (
            <div key={patient.patient_id} className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-300">
                  <IoPeopleOutline />
                </div>
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white">{patient.patient_name}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {patient.visits} visit{patient.visits === 1 ? '' : 's'} · last appointment {formatDateTime(patient.last_seen)}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">{patient.type} · {patient.reason ?? 'General consultation'}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={patient.active_status === 'completed' ? 'success' : 'brand'}>{patient.active_status.replace('_', ' ')}</Badge>
                <Link
                  to={`/app/messages?appointment=${patient.appointment_id}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:text-slate-200 dark:hover:bg-surface-dark-muted"
                >
                  <IoChatbubblesOutline className="h-4 w-4" /> Message
                </Link>
                <Button type="button" size="sm" variant="secondary" onClick={() => setEhrPatient(patient)}>Open EHR</Button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Modal
        open={!!careAdmission}
        onClose={closeCareModal}
        title={careAdmission ? `Rounds & MAR · ${careAdmission.patient_name}` : 'Rounds & MAR'}
        wide
      >
        {careAdmission && (
          <div className="max-h-[75vh] space-y-5 overflow-y-auto pr-1">
            <div className="rounded-xl bg-surface-muted p-3 text-xs text-slate-600 dark:bg-surface-dark-muted dark:text-slate-300">
              <span className="font-semibold">{careAdmission.hospital_name}</span>
              {careAdmission.ward_name || careAdmission.bed_number ? ` · ${careAdmission.ward_name ?? ''} ${careAdmission.bed_number ?? ''}` : ''}
              {' · '}{careAdmission.admission_reason}
            </div>

            {careAdmission.status === 'admitted' && (
              <form
                aria-labelledby={careFormHeadingId}
                className="space-y-4 rounded-xl border border-slate-200 p-4 dark:border-white/10"
                onSubmit={(e) => {
                  e.preventDefault();
                  const vitalPayload = Object.fromEntries(
                    Object.entries(vitals)
                      .filter(([, val]) => val.trim() !== '' && Number.isFinite(Number(val)))
                      .map(([k, val]) => [k, Number(val)]),
                  );
                  if (entryType === 'mar' && !medicationName.trim()) return;
                  addCareEntry.mutate(
                    {
                      admissionId: careAdmission.admission_id,
                      entryType,
                      vitals: vitalPayload,
                      medicationName: entryType === 'mar' ? medicationName : undefined,
                      dose: entryType === 'mar' ? dose : undefined,
                      marStatus: entryType === 'mar' ? marStatus : undefined,
                      notes: careNotes,
                    },
                    { onSuccess: resetCareForm },
                  );
                }}
              >
                <h3 id={careFormHeadingId} className="text-sm font-semibold text-slate-900 dark:text-white">
                  Log New Care Entry
                </h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    label="Entry Type"
                    value={entryType}
                    onChange={(e) => setEntryType(e.target.value as InpatientCareEntry['entry_type'])}
                  >
                    <option value="round_note">Round Note</option>
                    <option value="vitals">Vitals Check</option>
                    <option value="mar">MAR (Medication Administration)</option>
                    <option value="nursing_note">Nursing Note</option>
                  </Select>
                  {entryType === 'mar' && (
                    <Select
                      label="MAR Status"
                      value={marStatus}
                      onChange={(e) => setMarStatus(e.target.value as 'given' | 'held' | 'refused' | 'scheduled')}
                    >
                      <option value="given">Given</option>
                      <option value="held">Held</option>
                      <option value="refused">Refused</option>
                      <option value="scheduled">Scheduled</option>
                    </Select>
                  )}
                </div>

                {entryType === 'mar' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input
                      label="Medication Name"
                      value={medicationName}
                      onChange={(e) => setMedicationName(e.target.value)}
                      placeholder="e.g. Ceftriaxone IV"
                      required
                    />
                    <Input
                      label="Dose & Route"
                      value={dose}
                      onChange={(e) => setDose(e.target.value)}
                      placeholder="e.g. 1g IV q12h"
                    />
                  </div>
                )}

                {entryType === 'vitals' && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    {VITAL_FIELDS.map((vf) => (
                      <Input
                        key={vf.key}
                        label={vf.label}
                        type="number"
                        step="any"
                        value={vitals[vf.key] ?? ''}
                        onChange={(e) => setVitals((prev) => ({ ...prev, [vf.key]: e.target.value }))}
                        placeholder={vf.placeholder}
                      />
                    ))}
                  </div>
                )}

                <div>
                  <label htmlFor={careNotesId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Clinical / MAR Notes
                  </label>
                  <textarea
                    id={careNotesId}
                    value={careNotes}
                    onChange={(e) => setCareNotes(e.target.value)}
                    rows={3}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-surface px-3.5 py-2.5 text-sm text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
                    placeholder="Document assessment, response to therapy, or reason medication was held/refused..."
                  />
                </div>

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    size="sm"
                    loading={addCareEntry.isPending}
                    disabled={entryType === 'mar' && !medicationName.trim()}
                  >
                    Save Entry
                  </Button>
                </div>
              </form>
            )}

            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Inpatient Care Timeline</h3>
              {careEntries.isLoading && <Skeleton className="h-20 w-full" />}
              {!careEntries.isLoading && (careEntries.data ?? []).length === 0 && (
                <p className="text-sm text-slate-500">No round notes, vitals, or MAR entries recorded yet.</p>
              )}
              <div className="space-y-2">
                {(careEntries.data ?? []).map((entry) => (
                  <div key={entry.id} className="rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="brand">{ENTRY_TYPE_LABELS[entry.entry_type] ?? entry.entry_type}</Badge>
                        {entry.mar_status && <Badge tone={MAR_TONE(entry.mar_status)}>{entry.mar_status}</Badge>}
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-200">{entry.author_name}</span>
                      </div>
                      <span className="text-xs text-slate-400">{formatDateTime(entry.created_at)}</span>
                    </div>
                    {entry.medication_name && (
                      <p className="mt-1.5 text-xs font-medium text-slate-800 dark:text-slate-100">
                        {entry.medication_name}{entry.dose ? ` · ${entry.dose}` : ''}
                      </p>
                    )}
                    {entry.vitals && Object.keys(entry.vitals).length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-300">
                        {Object.entries(entry.vitals).map(([k, v]) => (
                          <span key={k} className="rounded-md bg-slate-100 px-2 py-0.5 dark:bg-white/10">
                            {k}: {String(v)}
                          </span>
                        ))}
                      </div>
                    )}
                    {entry.notes && <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{entry.notes}</p>}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </Modal>

      <Modal
        open={!!labAdmission}
        onClose={closeLabModal}
        title={labAdmission ? `Order Inpatient Lab · ${labAdmission.patient_name}` : 'Order Inpatient Lab'}
        wide
      >
        {labAdmission && (
          <form
            aria-labelledby={labFormHeadingId}
            className="max-h-[75vh] space-y-4 overflow-y-auto pr-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (!labId || selectedTests.length === 0) return;
              createInpatientLab.mutate(
                {
                  admissionId: labAdmission.admission_id,
                  labId,
                  priority: labPriority,
                  testIds: selectedTests,
                },
                { onSuccess: closeLabModal },
              );
            }}
          >
            <h3 id={labFormHeadingId} className="sr-only">Order Inpatient Diagnostic Tests</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="Verified Laboratory"
                value={labId}
                onChange={(e) => setLabId(e.target.value)}
                required
              >
                <option value="">Select laboratory</option>
                {(laboratories.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}{l.city ? ` · ${l.city}` : ''}
                  </option>
                ))}
              </Select>
              <Select
                label="Priority"
                value={labPriority}
                onChange={(e) => setLabPriority(e.target.value as Urgency)}
              >
                <option value="low">Low</option>
                <option value="standard">Standard</option>
                <option value="high">High</option>
                <option value="critical">Critical / STAT</option>
              </Select>
            </div>
            <Input
              label="Filter Laboratory Tests"
              value={testSearch}
              onChange={(e) => setTestSearch(e.target.value)}
              placeholder="Search by test name, code, or category..."
            />
            <div className="grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">
              {filteredTests.map((t) => (
                <label key={t.id} className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10">
                  <input
                    type="checkbox"
                    checked={selectedTests.includes(t.id)}
                    onChange={() =>
                      setSelectedTests((prev) =>
                        prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id],
                      )
                    }
                  />
                  <span>
                    <strong className="block">{t.name}</strong>
                    <span className="text-xs text-slate-400">{t.code}{t.category ? ` · ${t.category}` : ''}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={closeLabModal}>Cancel</Button>
              <Button
                type="submit"
                loading={createInpatientLab.isPending}
                disabled={!labId || selectedTests.length === 0}
              >
                Submit Inpatient Lab Order ({selectedTests.length})
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={!!dischargeAdmission}
        onClose={closeDischargeModal}
        title={dischargeAdmission ? `Structured Discharge · ${dischargeAdmission.patient_name}` : 'Structured Discharge'}
        wide
      >
        {dischargeAdmission && (
          <form
            aria-labelledby={dischargeFormHeadingId}
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const feeNum = stayFeeBdt.trim() === '' ? 0 : Number(stayFeeBdt);
              doctorDischarge.mutate(
                {
                  admissionId: dischargeAdmission.admission_id,
                  notes: dischargeNotes,
                  summary: {
                    primary_diagnosis: primaryDiagnosis,
                    hospital_course: hospitalCourse,
                    follow_up_instructions: followUpInstructions,
                  },
                  stayFeeBdt: Number.isFinite(feeNum) ? Math.max(0, feeNum) : 0,
                },
                { onSuccess: closeDischargeModal },
              );
            }}
          >
            <h3 id={dischargeFormHeadingId} className="sr-only">Submit Inpatient Discharge Summary</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Primary Diagnosis"
                value={primaryDiagnosis}
                onChange={(e) => setPrimaryDiagnosis(e.target.value)}
                placeholder="e.g. Acute bronchitis, stabilized"
                required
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
              <label htmlFor={courseId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                Hospital Course
              </label>
              <textarea
                id={courseId}
                value={hospitalCourse}
                onChange={(e) => setHospitalCourse(e.target.value)}
                rows={3}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-surface px-3.5 py-2.5 text-sm text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
                placeholder="Summarize inpatient interventions, labs, and recovery trajectory..."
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
                placeholder="Return clinic visit date, home medications, warning symptoms..."
              />
            </div>
            <div>
              <label htmlFor={dischargeNotesId} className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                Discharge Note
              </label>
              <textarea
                id={dischargeNotesId}
                value={dischargeNotes}
                onChange={(e) => setDischargeNotes(e.target.value)}
                rows={2}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-surface px-3.5 py-2.5 text-sm text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
                placeholder="Additional clinical remarks recorded on discharge..."
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={closeDischargeModal}>Cancel</Button>
              <Button type="submit" variant="danger" loading={doctorDischarge.isPending}>
                Confirm Structured Discharge
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {ehrPatient && (
        <PatientEhrModal
          open
          onClose={() => setEhrPatient(null)}
          patientId={ehrPatient.patient_id}
          patientName={ehrPatient.patient_name}
          appointmentId={ehrPatient.appointment_id}
        />
      )}
    </PageTransition>
  );
}
