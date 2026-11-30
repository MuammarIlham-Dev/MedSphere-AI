import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { IoPeopleOutline, IoCheckmarkDoneOutline, IoTimeOutline, IoStarOutline } from 'react-icons/io5';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { KpiCard, Skeleton, EmptyState, PageHeader } from '@/components/ui/KpiCard';
import { FullPageLoader } from '@/components/ui/Spinner';
import { PageTransition } from '@/components/transitions/PageTransition';
import { formatTime } from '@/lib/utils';
import { useTodayQueue, useUpdateAppointmentStatus } from '@/hooks/queries/useAppointmentQueries';
import { useAuthStore } from '@/stores/authStore';
import { useDoctorInpatientAdmissions, useMyDoctor } from '@/hooks/queries/useDoctorQueries';
import { useHospitalsByCity } from '@/hooks/queries/useHospitalQueries';
import { useUiStore } from '@/stores/uiStore';
import type { Appointment, AppointmentStatus } from '@/types';
import { useReveal } from '@/lib/gsap';
import { ScheduleSettings } from '@/components/doctor/ScheduleSettings';
import { DoctorProfileSettings } from '@/components/doctor/DoctorProfileSettings';
import { DoctorAnalytics } from '@/components/doctor/DoctorAnalytics';
import { DoctorOnboarding } from './DoctorOnboarding';
import { PatientEhrModal } from '@/components/ehr/PatientEhrModal';
import { DoctorCredentials } from '@/components/doctor/DoctorCredentials';

const NEXT: Partial<Record<AppointmentStatus, AppointmentStatus>> = {
  booked: 'confirmed', confirmed: 'checked_in', checked_in: 'in_progress', in_progress: 'completed',
};

const canJoinVideo = (appointment: Appointment) => {
  if (appointment.type !== 'video' || !['confirmed', 'checked_in', 'in_progress'].includes(appointment.status)) return false;
  const start = new Date(appointment.scheduled_at).getTime();
  const now = Date.now();
  return now >= start - 15 * 60_000 && now <= start + appointment.duration_min * 60_000 + 60 * 60_000;
};

export default function DoctorDashboard() {
  const profile = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const { data: doctor, isLoading: isDoctorLoading } = useMyDoctor(profile?.id);
  const verifiedDoctor = doctor?.verification === 'verified';
  const queue = useTodayQueue(doctor?.id);
  const inpatientAdmissions = useDoctorInpatientAdmissions(verifiedDoctor);
  const verifiedHospitals = useHospitalsByCity('');
  const setStatus = useUpdateAppointmentStatus();
  const rootRef = useRef<HTMLDivElement>(null);
  useReveal(rootRef);

  const [ehrPatient, setEhrPatient] = useState<{ patientId: string; patientName: string; appointmentId: string } | null>(null);

  const affiliatedHospitalName = useMemo(() => {
    if (!doctor?.hospital_id) return null;
    return (verifiedHospitals.data ?? []).find((h) => h.id === doctor.hospital_id)?.name ?? 'Affiliated Hospital';
  }, [verifiedHospitals.data, doctor?.hospital_id]);

  const items = queue.data ?? [];
  const current = items.find((a) => a.status === 'in_progress') ?? items.find((a) => a.status === 'checked_in');
  const done = items.filter((a) => a.status === 'completed').length;
  const activeCount = items.filter((a) => !['cancelled', 'no_show'].includes(a.status)).length;
  const admittedCount = (inpatientAdmissions.data ?? []).length;

  if (isDoctorLoading) {
    return <FullPageLoader />;
  }

  if (doctor === null) {
    if (!profile) return null;
    return (
      <PageTransition>
        <DoctorOnboarding profileId={profile.id} />
      </PageTransition>
    );
  }

  if (!doctor) {
    return (
      <PageTransition>
        <PageHeader title="Today's practice" subtitle="Clinician profile unavailable" />
        <Card className="p-6">
          <EmptyState
            title="Clinician profile unavailable"
            hint="Sign in with a verified clinician account or complete doctor onboarding to manage your queue."
          />
        </Card>
      </PageTransition>
    );
  }

  if (doctor?.verification === 'pending') {
    return (
      <PageTransition>
        <div className="mx-auto max-w-2xl pt-8 pb-12">
          <PageHeader title="Application under review" subtitle="Your doctor application is currently being reviewed by our administrators." />
          <Card className="mt-6 p-6">
            <EmptyState title="Verification Pending" hint="Upload your professional evidence below so an administrator can complete the review." />
          </Card>
          <DoctorCredentials doctor={doctor} />
        </div>
      </PageTransition>
    );
  }

  if (doctor?.verification === 'rejected' || doctor?.verification === 'suspended') {
    return (
      <PageTransition>
        <div className="mx-auto max-w-2xl pt-8 pb-12">
          <PageHeader title="Access restricted" subtitle={`Your account has been ${doctor.verification}.`} />
          <Card className="mt-6 p-6">
            <EmptyState title="Access Restricted" hint="Submit updated evidence and contact support for the next verification decision." />
          </Card>
          <DoctorCredentials doctor={doctor} />
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <div ref={rootRef}>
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <PageHeader
          title="Today's practice"
          subtitle={`${doctor.specialty} · ${activeCount} patients scheduled${affiliatedHospitalName ? ` · ${affiliatedHospitalName}` : ''}`}
        />
        <div className="flex flex-wrap items-center gap-2">
          {affiliatedHospitalName && <Badge tone="success">Hospital Privileged</Badge>}
          <Link to="/app/doctor/patients">
            <Button variant="secondary" size="sm">
              Inpatient Rounds & Patients{admittedCount > 0 ? ` (${admittedCount})` : ''}
            </Button>
          </Link>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Patients today" value={activeCount} icon={<IoPeopleOutline className="h-5 w-5" />} />
        <KpiCard label="Completed" value={done} icon={<IoCheckmarkDoneOutline className="h-5 w-5" />} />
        <KpiCard label="Current token" value={current ? `#${current.token_number}` : '—'} icon={<IoTimeOutline className="h-5 w-5" />} />
        <KpiCard label="Rating" value={doctor ? `${String(doctor.rating_avg)} (${String(doctor.rating_count)})` : '—'} icon={<IoStarOutline className="h-5 w-5" />} />
      </div>

      <Card className="mt-6">
        <CardHeader title="Live queue" subtitle="Advance patients through the consultation flow" />
        <ul className="divide-y divide-slate-100 dark:divide-white/5">
          {queue.isLoading && <li className="p-5"><Skeleton className="h-12 w-full" /></li>}
          {items.length === 0 && !queue.isLoading && <li className="p-5"><EmptyState title="No patients scheduled today" /></li>}
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div className="flex items-center gap-4">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-sm font-bold text-brand-700 dark:bg-brand-950 dark:text-brand-300">
                  {a.token_number}
                </span>
                <div>
                  <p className="text-sm font-medium">{a.patient_name}</p>
                  <p className="text-xs text-slate-400">{formatTime(a.scheduled_at)} · {a.type} · {a.reason ?? 'General consultation'}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={a.status === 'completed' ? 'success' : a.status === 'cancelled' ? 'danger' : 'brand'}>{a.status.replace('_', ' ')}</Badge>
                {NEXT[a.status] && (
                  <Button size="sm" onClick={() => setStatus.mutate({ id: a.id, status: NEXT[a.status]! },
                    { onError: (e) => toast('error', e.message) })}>
                    {NEXT[a.status] === 'completed' ? 'Complete' : 'Advance'}
                  </Button>
                )}
                {canJoinVideo(a) && (
                  <Link to={`/app/consult/${a.id}`}><Button size="sm" variant="secondary">Join video</Button></Link>
                )}
                <Button size="sm" variant="secondary" onClick={() => setEhrPatient({ patientId: a.patient_id, patientName: a.patient_name || 'Unknown', appointmentId: a.id })}>
                  View EHR
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      {doctor?.id && (
        <DoctorAnalytics doctorId={doctor.id} />
      )}

      {doctor?.id && (
        <>
          <DoctorProfileSettings doctor={doctor} />
          <ScheduleSettings doctorId={doctor.id} />
        </>
      )}
      
      {ehrPatient && (
        <PatientEhrModal
          open={true}
          onClose={() => setEhrPatient(null)}
          patientId={ehrPatient.patientId}
          patientName={ehrPatient.patientName}
          appointmentId={ehrPatient.appointmentId}
        />
      )}
      </div>
    </PageTransition>
  );
}
