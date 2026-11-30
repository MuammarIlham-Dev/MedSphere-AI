import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PageHeader, KpiCard, EmptyState } from '@/components/ui/KpiCard';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Input';
import { PageTransition } from '@/components/transitions/PageTransition';
import { useAuthStore } from '@/stores/authStore';
import { useMyHospital, useSetHospitalErStatus } from '@/hooks/queries/useHospitalQueries';
import { useHospitalAdmissions, useHospitalBedRequests, useHospitalBeds } from '@/hooks/queries/useBedQueries';
import { useEmergencyMedicalId, useHospitalIncomingEmergencies } from '@/hooks/queries/useEmergencyQueries';
import { emergencyService } from '@/services/emergency.service';
import { useUiStore } from '@/stores/uiStore';
import { FacilityOnboardingCard } from '@/components/facility/FacilityOnboardingCard';
import { useReveal } from '@/lib/gsap';

const TRAUMA_LABELS: Record<number, string> = {
  1: 'Level I — Comprehensive Trauma Center',
  2: 'Level II — Major Trauma Center',
  3: 'Level III — General Emergency Trauma',
  4: 'Level IV — Initial Stabilization',
};

export default function HospitalDashboard() {
  const profile = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  const { data: hospital, isLoading: hospitalLoading } = useMyHospital(profile?.id);
  const beds = useHospitalBeds(hospital?.id);
  const requests = useHospitalBedRequests(hospital?.id);
  const admissions = useHospitalAdmissions(hospital?.id);
  const incomingEr = useHospitalIncomingEmergencies(hospital?.verification === 'verified');
  const setErStatus = useSetHospitalErStatus();
  const rootRef = useRef<HTMLDivElement>(null);
  useReveal(rootRef);

  const [traumaLevel, setTraumaLevel] = useState<string>('');
  const [inspectedErId, setInspectedErId] = useState<string | null>(null);
  const erMedicalId = useEmergencyMedicalId(inspectedErId ?? undefined, Boolean(inspectedErId));
  const erFormTitleId = useId();

  useEffect(() => {
    setTraumaLevel(hospital?.trauma_level ? String(hospital.trauma_level) : '');
  }, [hospital?.trauma_level]);

  const resolveArrivedEr = useMutation({
    mutationFn: (emergencyId: string) => emergencyService.updateStatus(emergencyId, 'resolved'),
    onSuccess: () => {
      toast('success', 'Arrived emergency case marked resolved');
      void qc.invalidateQueries({ queryKey: ['hospital-incoming-emergencies'] });
      void qc.invalidateQueries({ queryKey: ['active-emergencies'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to resolve emergency case'),
  });

  const inventory = beds.data ?? [];
  const activeAdmissions = (admissions.data ?? []).filter((a) => a.status === 'admitted');
  const pendingRequests = (requests.data ?? []).filter((r) => ['requested', 'reviewing'].includes(r.status));
  const operationalBeds = inventory.filter((b) => b.status !== 'blocked');
  const availableBeds = inventory.filter((b) => b.status === 'available');
  const occupiedBeds = inventory.filter((b) => b.status === 'occupied');
  const reservedBeds = inventory.filter((b) => b.status === 'reserved');
  const icuBeds = inventory.filter((b) => b.category === 'icu' && b.status !== 'blocked');
  const icuAvailable = icuBeds.filter((b) => b.status === 'available');

  const occupancy = operationalBeds.length ? Math.round(((occupiedBeds.length + reservedBeds.length) / operationalBeds.length) * 100) : 0;

  const bedSummary = useMemo(() => [
    ['Available', availableBeds.length, 'success'],
    ['Reserved', reservedBeds.length, 'warning'],
    ['Occupied', occupiedBeds.length, 'info'],
    ['Maintenance/other', Math.max(operationalBeds.length - availableBeds.length - reservedBeds.length - occupiedBeds.length, 0), 'neutral'],
  ] as const, [availableBeds.length, reservedBeds.length, occupiedBeds.length, operationalBeds.length]);

  if (hospitalLoading) {
    return (
      <PageTransition>
        <div className="p-8 text-center text-sm text-slate-400">Loading hospital workspace…</div>
      </PageTransition>
    );
  }

  if (!hospital || hospital.verification !== 'verified') {
    return (
      <PageTransition>
        <PageHeader title="Hospital Operations" subtitle="Complete verification to unlock bed management, inpatient care, and ER intake." />
        <FacilityOnboardingCard kind="hospital" existingStatus={hospital?.verification} facilityName={hospital?.name} />
      </PageTransition>
    );
  }

  const incomingList = incomingEr.data ?? [];
  const parsedTrauma = traumaLevel ? Number(traumaLevel) : null;

  return (
    <PageTransition>
      <div ref={rootRef}>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <PageHeader title={hospital.name} subtitle={(hospital.city ?? '') + ' · ' + hospital.type} />
          <div className="flex flex-wrap gap-2">
            <Link to="/app/hospital/inpatient"><Button>Open Inpatient Operations</Button></Link>
            <Link to="/app/hospital/beds"><Button variant="secondary">Manage Beds</Button></Link>
          </div>
        </div>

        <Card className="mt-4">
          <CardHeader
            title="ER Capacity & Diversion Status"
            subtitle={`Emergency capacity: ${hospital.emergency_capacity} bays · ${hospital.trauma_level ? (TRAUMA_LABELS[hospital.trauma_level] ?? `Trauma Level ${hospital.trauma_level}`) : 'Trauma level not set'}`}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={hospital.er_diversion ? 'danger' : 'success'}>
                  {hospital.er_diversion ? 'ER Diversion Active' : 'ER Open'}
                </Badge>
                <Button
                  type="button"
                  size="sm"
                  variant={hospital.er_diversion ? 'success' : 'danger'}
                  aria-pressed={Boolean(hospital.er_diversion)}
                  loading={setErStatus.isPending}
                  onClick={() =>
                    setErStatus.mutate({
                      hospitalId: hospital.id,
                      erDiversion: !hospital.er_diversion,
                      traumaLevel: parsedTrauma ?? hospital.trauma_level ?? null,
                    })
                  }
                >
                  {hospital.er_diversion ? 'Disable ER Diversion' : 'Enable ER Diversion'}
                </Button>
              </div>
            }
          />
          <form
            aria-labelledby={erFormTitleId}
            className="flex flex-col gap-3 p-5 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              setErStatus.mutate({
                hospitalId: hospital.id,
                erDiversion: Boolean(hospital.er_diversion),
                traumaLevel: parsedTrauma,
              });
            }}
          >
            <h3 id={erFormTitleId} className="sr-only">ER Trauma Level Configuration</h3>
            <div className="w-full sm:max-w-xs">
              <Select
                label="Trauma Level (I–IV)"
                name="trauma_level"
                value={traumaLevel}
                onChange={(e) => setTraumaLevel(e.target.value)}
              >
                <option value="">Keep current / unset</option>
                <option value="1">Level I — Comprehensive</option>
                <option value="2">Level II — Major Trauma</option>
                <option value="3">Level III — General Emergency</option>
                <option value="4">Level IV — Stabilization</option>
              </Select>
            </div>
            <Button type="submit" size="sm" variant="secondary" loading={setErStatus.isPending}>
              Save Trauma Level
            </Button>
          </form>
        </Card>

        {incomingList.length > 0 && (
          <Card className="mt-4 border-red-300 bg-red-50/70 dark:border-red-900 dark:bg-red-950/30">
            <CardHeader
              title={`Incoming Emergency ER Pre-Alerts (${incomingList.length})`}
              subtitle="Ambulance or emergency dispatch routed these critical patients to your emergency department"
            />
            <div className="divide-y divide-red-200/70 px-5 pb-4 dark:divide-red-900/40">
              {incomingList.map((e) => (
                <div key={e.id} className="py-2.5 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-red-700 dark:text-red-300">SOS-{e.id.slice(0, 6).toUpperCase()}</span>
                      <span className="ml-2 capitalize text-slate-700 dark:text-slate-200">{e.type} emergency</span>
                      {e.address && <span className="ml-2 text-xs text-slate-500">· {e.address}</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone="danger">{e.status.replace('_', ' ')}</Badge>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setInspectedErId((prev) => (prev === e.id ? null : e.id))}
                      >
                        {inspectedErId === e.id ? 'Hide Medical ID' : 'Medical ID'}
                      </Button>
                      {e.status === 'arrived' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="success"
                          loading={resolveArrivedEr.isPending && resolveArrivedEr.variables === e.id}
                          onClick={() => resolveArrivedEr.mutate(e.id)}
                        >
                          Mark Arrived Case Resolved
                        </Button>
                      )}
                    </div>
                  </div>
                  {inspectedErId === e.id && (
                    <div className="mt-2 rounded-xl border border-red-200 bg-white/80 p-3 text-xs dark:border-red-900/60 dark:bg-surface-dark-soft">
                      {erMedicalId.isLoading ? (
                        <p className="text-slate-500">Loading patient Medical ID…</p>
                      ) : erMedicalId.isError || !erMedicalId.data ? (
                        <p className="text-slate-500">Medical ID details unavailable for this incident.</p>
                      ) : (
                        <div className="flex flex-wrap gap-3 text-slate-700 dark:text-slate-200">
                          <span><strong>Patient:</strong> {erMedicalId.data.full_name}</span>
                          <span><strong>Blood:</strong> {erMedicalId.data.blood_group ?? 'Unknown'}</span>
                          <span><strong>Allergies:</strong> {erMedicalId.data.allergies?.length ? erMedicalId.data.allergies.join(', ') : 'None recorded'}</span>
                          <span><strong>Conditions:</strong> {erMedicalId.data.chronic_conditions?.length ? erMedicalId.data.chronic_conditions.join(', ') : 'None recorded'}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>
        )}

        <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard label="Operational beds" value={operationalBeds.length} />
          <KpiCard label="Available beds" value={availableBeds.length} />
          <KpiCard label="Active admissions" value={activeAdmissions.length} />
          <KpiCard label="Pending requests" value={pendingRequests.length} />
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Live capacity" subtitle="Derived from hospital bed inventory; manual capacity overrides are blocked." />
            <div className="p-5">
              <div className="flex items-end justify-between">
                <div>
                  <p className="text-3xl font-bold text-slate-900 dark:text-white">{occupancy}%</p>
                  <p className="text-sm text-slate-500">occupied or reserved</p>
                </div>
                <p className="text-sm text-slate-500">{availableBeds.length} beds free · {icuAvailable.length} ICU free</p>
              </div>
              <div className="mt-4 h-3 overflow-hidden rounded-full bg-slate-100 dark:bg-surface-dark-muted">
                <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: occupancy + '%' }} />
              </div>
              <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {bedSummary.map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-surface-muted p-3 dark:bg-surface-dark-muted">
                    <p className="text-lg font-semibold text-slate-900 dark:text-white">{value}</p>
                    <p className="text-xs text-slate-500">{label}</p>
                  </div>
                ))}
              </div>
              <p className="mt-4 text-xs text-slate-400">ICU: {icuAvailable.length}/{icuBeds.length} available.</p>
            </div>
          </Card>

          <Card>
            <CardHeader title="Pending bed requests" subtitle="Independent of doctor appointment booking." />
            <div>
              {pendingRequests.slice(0, 6).map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-3 border-b border-slate-100 p-4 last:border-b-0 dark:border-white/5">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-900 dark:text-white">{r.patient_name_snapshot}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{r.category} · {r.reason}</p>
                  </div>
                  <Badge tone={r.is_emergency ? 'danger' : 'info'}>{r.status}</Badge>
                </div>
              ))}
              {pendingRequests.length === 0 && <EmptyState title="No pending requests" />}
            </div>
          </Card>
        </div>

        <Card className="mt-6">
          <CardHeader title="Current inpatient stays" subtitle="Operational view of admitted patients." action={
            <Link to="/app/hospital/inpatient"><Button size="sm" variant="ghost">View all</Button></Link>
          } />
          <div>
            {activeAdmissions.slice(0, 8).map((a) => (
              <div key={a.id} className="flex flex-col gap-2 border-b border-slate-100 p-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between dark:border-white/5">
                <div>
                  <p className="font-medium text-slate-900 dark:text-white">{a.patient_name_snapshot}</p>
                  <p className="text-xs text-slate-500">{a.admission_reason}</p>
                </div>
                <Badge tone={a.doctor_id ? 'success' : 'warning'}>{a.doctor_id ? 'Clinician assigned' : 'Needs clinician'}</Badge>
              </div>
            ))}
            {activeAdmissions.length === 0 && <EmptyState title="No active admissions" />}
          </div>
        </Card>
      </div>
    </PageTransition>
  );
}
