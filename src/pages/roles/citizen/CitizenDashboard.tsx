import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { KpiCard, Skeleton, EmptyState, PageHeader } from '@/components/ui/KpiCard';
import { PageTransition } from '@/components/transitions/PageTransition';
import { Popover } from '@/components/ui/Popover';
import { cn, formatDateTime } from '@/lib/utils';
import {
  IoCalendarOutline,
  IoWaterOutline,
  IoMedkitOutline,
  IoDocumentTextOutline,
  IoHeartOutline,
  IoBodyOutline,
  IoBarbellOutline,
  IoChatbubblesOutline,
  IoFlaskOutline,
  IoPeopleOutline,
} from 'react-icons/io5';
import { Link } from 'react-router-dom';
import { useMyAppointments } from '@/hooks/queries/useAppointmentQueries';
import { useMyPrescriptions, useMyMedicalRecords, useMyLabReports } from '@/hooks/queries/useEhrQueries';
import { useAuthStore } from '@/stores/authStore';
import { useEffect, useRef, useState } from 'react';
import { useReveal } from '@/lib/gsap';
import { AlertTriangle, Clock3, ArrowRight, Pause, Play } from 'lucide-react';
import * as bloodQueries from '@/hooks/queries/useBloodQueries';
import * as bloodBroadcastQueries from '@/hooks/queries/useBloodBroadcastQueries';
import { useI18n } from '@/lib/i18n';
import { BloodDonorStatusCard } from '@/components/blood/BloodDonorStatusCard';
import { EmergencyBloodAlertModal } from '@/components/blood/EmergencyBloodAlertModal';
import { computeBloodDonorEligibility, formatBroadcastRemaining } from '@/lib/bloodEligibility';

export default function CitizenDashboard() {
  const { t } = useI18n();
  const profile = useAuthStore((s) => s.profile);
  const { data: appointments, isLoading } = useMyAppointments();
  const { data: prescriptions } = useMyPrescriptions();
  const { data: records } = useMyMedicalRecords();
  const { data: labs } = useMyLabReports();
  const { data: donor } = bloodQueries.useDonorProfile();
  const registerDonor = bloodQueries.useRegisterDonor?.() ?? { mutate: () => undefined, isPending: false };
  const bloodAlerts = bloodBroadcastQueries.useDonorBloodBroadcasts();
  const myResponses = bloodBroadcastQueries.useMyBloodBroadcastResponses?.() ?? { data: [] };
  const respondBroadcast = bloodBroadcastQueries.useRespondToBloodBroadcast?.() ?? {
    mutate: () => undefined,
    isPending: false,
  };
  const withdrawBroadcast = bloodBroadcastQueries.useWithdrawBloodBroadcastResponse?.() ?? {
    mutate: () => undefined,
    isPending: false,
  };
  const rootRef = useRef<HTMLDivElement>(null);
  useReveal(rootRef);

  const [now, setNow] = useState<number>(() => Date.now());
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const [pulsePaused, setPulsePaused] = useState(false);

  const eligibility = computeBloodDonorEligibility(donor, now);
  const activeBloodAlerts = bloodAlerts.data ?? [];
  const emergencyAlerts = activeBloodAlerts.filter((a) => a.broadcast_mode === 'emergency');
  const isReachableDonor = Boolean(donor && eligibility.eligible && donor.is_available);
  const hasVisibleAlerts = isReachableDonor && activeBloodAlerts.length > 0;
  const hasEmergencyAlert = isReachableDonor && emergencyAlerts.length > 0;

  useEffect(() => {
    if (!eligibility.inCooldown && !hasEmergencyAlert) return;
    const intervalMs = eligibility.inCooldown ? 1000 : 15_000;
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [eligibility.inCooldown, hasEmergencyAlert]);

  const upcoming = (appointments ?? []).filter(
    (a) =>
      new Date(a.scheduled_at) > new Date() &&
      ['booked', 'confirmed', 'checked_in', 'in_progress'].includes(a.status),
  );
  const activePrescriptions = (prescriptions ?? []).filter((p) => p.status === 'active').length;
  const docsCount = (records?.length ?? 0) + (labs?.length ?? 0);

  let bloodKpiDelta = 'Register as a donor';
  if (donor) {
    if (eligibility.isDeferred) {
      bloodKpiDelta = 'Medically deferred';
    } else if (eligibility.inCooldown) {
      bloodKpiDelta = `${eligibility.days}d ${String(eligibility.hours).padStart(2, '0')}:${String(eligibility.minutes).padStart(2, '0')}:${String(eligibility.seconds).padStart(2, '0')} until eligible`;
    } else if (donor.is_available) {
      bloodKpiDelta = 'Eligible · Visible to hospitals';
    } else {
      bloodKpiDelta = 'Eligible · Alerts paused';
    }
  }

  const leadEmergency = emergencyAlerts[0];

  return (
    <PageTransition>
      <div ref={rootRef}>
        <PageHeader
          title={`${t('dashboard.hello')}, ${profile?.full_name.split(' ')[0] ?? 'there'}`}
          subtitle={`${t('dashboard.digitalHealthId')}: ${profile?.digital_health_id ?? '—'}`}
        />

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard className="h-full" label="Upcoming appointments" value={upcoming.length} icon={<IoCalendarOutline className="h-5 w-5" />} />

          {hasEmergencyAlert ? (
            <button
              type="button"
              onClick={() => setShowEmergencyModal(true)}
              aria-label={`Emergency blood alert: ${emergencyAlerts.length} active request. Open hospital details`}
              className={cn(
                'group flex h-full w-full items-center gap-4 rounded-2xl bg-red-50/80 p-5 text-left shadow-card transition-colors hover:bg-red-50 dark:bg-red-950/30 dark:hover:bg-red-950/45 emergency-blood-pulse',
                pulsePaused && 'emergency-blood-pulse--paused',
              )}
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-600 dark:bg-red-900/60 dark:text-red-300">
                <IoWaterOutline className="h-5 w-5" />
              </span>
              <span className="min-w-0 block">
                <span className="block truncate text-xs font-semibold text-red-700 dark:text-red-300">
                  Blood Donation · Emergency
                </span>
                <span className="mt-0.5 block text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
                  {donor?.blood_group ?? profile?.blood_group ?? 'Alert'}
                </span>
                <span className="mt-0.5 block truncate text-xs font-medium text-red-700 dark:text-red-300">
                  {leadEmergency?.emergency_reason ?? 'Emergency blood needed'} ·{' '}
                  {leadEmergency
                    ? formatBroadcastRemaining(leadEmergency.needed_by ?? leadEmergency.broadcast_expires_at, now)
                    : ''}{' '}
                  · View details
                </span>
              </span>
            </button>
          ) : (
            <Link to="/app/blood-network" className="group flex h-full">
              <KpiCard
                className="h-full w-full"
                label="Blood Donation"
                value={donor?.blood_group ?? profile?.blood_group ?? 'Join Network'}
                delta={bloodKpiDelta}
                icon={<IoWaterOutline className="h-5 w-5 group-hover:text-rose-500 transition-colors" />}
              />
            </Link>
          )}

          <Link to="/app/records" className="group flex h-full">
            <KpiCard className="h-full w-full" label="Active prescriptions" value={activePrescriptions} icon={<IoMedkitOutline className="h-5 w-5 group-hover:text-brand-600 transition-colors" />} />
          </Link>
          <Link to="/app/records" className="group flex h-full">
            <KpiCard className="h-full w-full" label="Health documents" value={docsCount} icon={<IoDocumentTextOutline className="h-5 w-5 group-hover:text-brand-600 transition-colors" />} />
          </Link>
        </div>

        {/* Care Shortcuts: Care Messages, Diagnostics & Home Labs, Family & Dependents */}
        <div className="mt-6">
          <h2 className="mb-3 text-sm font-semibold text-slate-700 dark:text-slate-300">{t('dashboard.quickShortcuts')}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <Link
              to="/app/messages"
              className="group flex items-center justify-between rounded-2xl border border-slate-200/80 bg-surface p-4 shadow-sm transition-all hover:border-brand-300 hover:shadow-md dark:border-white/10 dark:bg-surface-dark-soft"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                  <IoChatbubblesOutline className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{t('dashboard.careMessages')}</p>
                  <p className="text-xs text-slate-500">Chat with your treating doctors</p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-600" />
            </Link>

            <Link
              to="/app/records#diagnostics"
              className="group flex items-center justify-between rounded-2xl border border-slate-200/80 bg-surface p-4 shadow-sm transition-all hover:border-brand-300 hover:shadow-md dark:border-white/10 dark:bg-surface-dark-soft"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                  <IoFlaskOutline className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{t('dashboard.diagnosticsLabs')}</p>
                  <p className="text-xs text-slate-500">Book lab tests &amp; home phlebotomy</p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-600" />
            </Link>

            <Link
              to="/app/profile#dependents"
              className="group flex items-center justify-between rounded-2xl border border-slate-200/80 bg-surface p-4 shadow-sm transition-all hover:border-brand-300 hover:shadow-md dark:border-white/10 dark:bg-surface-dark-soft"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400">
                  <IoPeopleOutline className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{t('dashboard.familyDependents')}</p>
                  <p className="text-xs text-slate-500">Manage family care profiles</p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-600" />
            </Link>
          </div>
        </div>

        {hasVisibleAlerts && (
          <div className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-4 shadow-sm dark:border-red-900 dark:bg-red-950/30">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-red-700 dark:text-red-300">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                  <span className="font-bold">
                    {hasEmergencyAlert ? 'Emergency blood broadcast active in your city' : 'Blood help may be needed in your city'}
                  </span>
                </div>
                <p className="mt-1 text-sm text-red-700/80 dark:text-red-200/80">
                  {leadEmergency
                    ? `${leadEmergency.hospital_name} needs ${leadEmergency.blood_group} blood (${leadEmergency.emergency_reason ?? 'Emergency transfusion'}) · ${formatBroadcastRemaining(leadEmergency.needed_by ?? leadEmergency.broadcast_expires_at, now)}.`
                    : 'A verified hospital has an active blood donor request.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {hasEmergencyAlert && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setPulsePaused((prev) => !prev)}
                  >
                    {pulsePaused ? (
                      <>
                        <Play className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                        Resume pulse
                      </>
                    ) : (
                      <>
                        <Pause className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                        Pause pulse
                      </>
                    )}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  onClick={() => setShowEmergencyModal(true)}
                >
                  <Clock3 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  {activeBloodAlerts.length} active alert{activeBloodAlerts.length === 1 ? '' : 's'}
                </Button>
              </div>
            </div>
          </div>
        )}

        <div className="mt-6">
          <BloodDonorStatusCard
            donor={donor}
            defaultBloodGroup={profile?.blood_group}
            isSaving={registerDonor.isPending}
            onSave={(input) => registerDonor.mutate(input)}
            showNetworkLink
          />
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <Card data-reveal>
            <CardHeader
              title={t('dashboard.upcomingAppointments')}
              subtitle={t('dashboard.upcomingSubtitle')}
              action={<Link to="/app/directory"><Button size="sm" variant="secondary">{t('common.bookNow')}</Button></Link>}
            />
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {isLoading && [0, 1, 2].map((i) => <li key={i} className="p-5"><Skeleton className="h-10 w-full" /></li>)}
              {!isLoading && upcoming.length === 0 && (
                <li className="p-5"><EmptyState title="No upcoming appointments" hint="Find a doctor and book your first consultation." /></li>
              )}
              {upcoming.slice(0, 5).map((a) => (
                <li key={a.id} className="flex items-center justify-between px-5 py-4">
                  <div>
                    <p className="text-sm font-medium">{a.doctor_name ?? 'Doctor'} · <span className="text-slate-400">{a.specialty}</span></p>
                    <p className="mt-0.5 text-xs text-slate-400">{formatDateTime(a.scheduled_at)} · Token #{a.token_number}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={a.type === 'video' ? 'info' : 'brand'}>{a.type}</Badge>
                    {a.type === 'video' && ['confirmed', 'checked_in', 'in_progress'].includes(a.status) && (
                      <Link to={`/app/consult/${a.id}`}><Button size="sm" variant="secondary">Join</Button></Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          {/* Health Metrics */}
          <Card data-reveal className="flex flex-col">
            <CardHeader title={t('dashboard.healthMetrics')} subtitle={t('dashboard.healthMetricsSubtitle')} />
            <div className="flex-1 p-6 pt-0">
              {(() => {
                const p = profile;
                if (!p?.weight_kg || !p?.height_cm || !p?.dob || !p?.gender) {
                  return (
                    <EmptyState
                      title="Incomplete Profile"
                      hint="Please update your weight, height, date of birth, and gender to view your health metrics."
                      action={<Link to="/app/profile"><Button size="sm">Update Profile</Button></Link>}
                    />
                  );
                }

                const dob = new Date(p.dob);
                const diff = Date.now() - dob.getTime();
                const age = Math.abs(new Date(diff).getUTCFullYear() - 1970);

                const bmi = p.weight_kg / Math.pow(p.height_cm / 100, 2);
                let bmiTone: 'danger' | 'warning' | 'success' | 'brand' = 'success';
                let bmiLabel = 'Normal weight';
                if (bmi < 18.5) { bmiTone = 'warning'; bmiLabel = 'Underweight'; }
                else if (bmi >= 25 && bmi < 30) { bmiTone = 'warning'; bmiLabel = 'Overweight'; }
                else if (bmi >= 30) { bmiTone = 'danger'; bmiLabel = 'Obese'; }

                // Mifflin-St Jeor (male: +5, female: -161, neutral midpoint for 'other': -78)
                const bmrBase = (10 * p.weight_kg) + (6.25 * p.height_cm) - (5 * age);
                const isNeutralEstimate = p.gender === 'other';
                const bmr = p.gender === 'male'
                  ? bmrBase + 5
                  : p.gender === 'female'
                    ? bmrBase - 161
                    : bmrBase - 78;

                const tdee = bmr * 1.2;

                return (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between rounded-xl bg-slate-50 p-4 dark:bg-white/5">
                      <div className="flex items-center gap-3">
                        <div className="rounded-full bg-brand-100 p-2 text-brand-600 dark:bg-brand-900/50 dark:text-brand-400">
                          <IoBodyOutline className="h-5 w-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-1">
                            <p className="text-sm font-medium text-slate-900 dark:text-white">BMI (Body Mass Index)</p>
                            <Popover>
                              <div className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
                                <p><strong>Body Mass Index</strong> is a measure of body fat based on height and weight.</p>
                                <ul className="space-y-1">
                                  <li>⚠️ Under 18.5: Underweight</li>
                                  <li>✅ 18.5 - 24.9: Healthy Weight</li>
                                  <li>⚠️ 25.0 - 29.9: Overweight</li>
                                  <li>🛑 30.0+: Obese</li>
                                </ul>
                              </div>
                            </Popover>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">Healthy range: 18.5 - 24.9</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-lg font-bold text-slate-900 dark:text-white">{bmi.toFixed(1)}</p>
                        <Badge tone={bmiTone} className="mt-1">{bmiLabel}</Badge>
                      </div>
                    </div>

                    <div className="flex items-center justify-between rounded-xl bg-slate-50 p-4 dark:bg-white/5">
                      <div className="flex items-center gap-3">
                        <div className="rounded-full bg-amber-100 p-2 text-amber-600 dark:bg-amber-900/50 dark:text-amber-400">
                          <IoHeartOutline className="h-5 w-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-1">
                            <p className="text-sm font-medium text-slate-900 dark:text-white">BMR (Basal Metabolic Rate)</p>
                            <Popover>
                              <div className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
                                <p><strong>BMR</strong> is the number of calories your body burns at complete rest.</p>
                                <p>Your body uses this energy to:</p>
                                <ul className="space-y-1">
                                  <li>❤️ Keep your heart beating</li>
                                  <li>🫁 Breathe</li>
                                  <li>🧠 Maintain brain function</li>
                                  <li>🌡️ Regulate body temperature</li>
                                  <li>🧬 Perform basic cell functions</li>
                                </ul>
                              </div>
                            </Popover>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {isNeutralEstimate
                              ? 'Neutral Mifflin-St Jeor estimate (midpoint between male & female constants)'
                              : 'Calories burned at rest'}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-lg font-bold text-slate-900 dark:text-white">{Math.round(bmr)} <span className="text-sm font-normal text-slate-500">kcal</span></p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between rounded-xl bg-slate-50 p-4 dark:bg-white/5">
                      <div className="flex items-center gap-3">
                        <div className="rounded-full bg-emerald-100 p-2 text-emerald-600 dark:bg-emerald-900/50 dark:text-emerald-400">
                          <IoBarbellOutline className="h-5 w-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-1">
                            <p className="text-sm font-medium text-slate-900 dark:text-white">TDEE</p>
                            <Popover>
                              <div className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
                                <p><strong>Total Daily Energy Expenditure</strong> is how many calories you burn per day.</p>
                                <p>It is calculated by multiplying your BMR by your activity level.</p>
                                <ul className="space-y-1">
                                  <li>🛋️ <strong>Sedentary:</strong> Little or no exercise</li>
                                  <li>🚶 <strong>Light:</strong> Exercise 1-3 days/week</li>
                                  <li>🏃 <strong>Moderate:</strong> Exercise 3-5 days/week</li>
                                  <li>🏋️ <strong>Active:</strong> Hard exercise 6-7 days/week</li>
                                </ul>
                              </div>
                            </Popover>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">Daily energy expenditure (Sedentary)</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-lg font-bold text-slate-900 dark:text-white">{Math.round(tdee)} <span className="text-sm font-normal text-slate-500">kcal</span></p>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </Card>
        </div>
      </div>

      <EmergencyBloodAlertModal
        open={showEmergencyModal}
        onClose={() => setShowEmergencyModal(false)}
        alerts={activeBloodAlerts}
        myResponses={myResponses.data ?? []}
        onRespond={(requestId) => respondBroadcast.mutate(requestId)}
        onWithdraw={(responseId) => withdrawBroadcast.mutate(responseId)}
        isResponding={respondBroadcast.isPending}
        isWithdrawing={withdrawBroadcast.isPending}
      />
    </PageTransition>
  );
}
