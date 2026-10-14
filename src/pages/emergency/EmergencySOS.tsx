import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { EmptyState, PageHeader } from '@/components/ui/KpiCard';
import { PageTransition } from '@/components/transitions/PageTransition';
import { cn } from '@/lib/utils';
import { useEffect, useRef, useState } from 'react';
import {
  IoMedkitOutline, IoNavigateOutline, IoCheckmarkCircle, IoLocationOutline,
  IoFlameOutline, IoCarOutline, IoShieldCheckmarkOutline, IoPulseOutline, IoWarningOutline,
} from 'react-icons/io5';
import { useSOS, useActiveEmergency, useAmbulanceTrack } from '@/hooks/queries/useEmergencyQueries';
import { useMyEmergencyAgencyResponse } from '@/hooks/queries/useEmergencyAgencyQueries';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

const STEPS = ['active', 'dispatched', 'on_scene', 'transporting', 'arrived', 'resolved'] as const;

const SCENARIOS = [
  { value: 'medical', label: 'Medical', icon: IoMedkitOutline, hint: 'Illness, injury, urgent medical help' },
  { value: 'accident', label: 'Accident', icon: IoCarOutline, hint: 'Road or other serious accident' },
  { value: 'fire', label: 'Fire', icon: IoFlameOutline, hint: 'Fire or immediate fire danger' },
  { value: 'police', label: 'Police', icon: IoShieldCheckmarkOutline, hint: 'Crime, violence, immediate safety threat' },
] as const;

export default function EmergencySOS() {
  const profile = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const sos = useSOS();
  const { data: emergency } = useActiveEmergency();
  const ambulanceLocation = useAmbulanceTrack(emergency?.assigned_ambulance_id ?? undefined);
  const agencyResponse = useMyEmergencyAgencyResponse(emergency?.id);
  const [scenario, setScenario] = useState<(typeof SCENARIOS)[number]['value']>('medical');
  const [now, setNow] = useState(() => Date.now());

  // Guardian AI: Journey Dead-Man's Switch & Impact / Crash Detection
  const [guardianActive, setGuardianActive] = useState(false);
  const [journeyMinutes, setJourneyMinutes] = useState(15);
  const [journeySecondsLeft, setJourneySecondsLeft] = useState<number | null>(null);
  const [crashCountdown, setCrashCountdown] = useState<number | null>(null);
  const [lastGForce, setLastGForce] = useState<number>(1.0);
  const triggeredRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const triggerWithScenario = (overrideScenario?: (typeof SCENARIOS)[number]['value']) => {
    const activeScenario = overrideScenario ?? scenario;
    if (emergency) return toast('info', 'You already have an active emergency');
    if (!('geolocation' in navigator)) return toast('error', 'Geolocation unavailable on this device');

    navigator.geolocation.getCurrentPosition(
      (pos) => sos.mutate(
        {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          type: activeScenario,
          city: profile?.city ?? undefined,
        },
        {
          onSuccess: () => toast(
            'success',
            activeScenario.charAt(0).toUpperCase() + activeScenario.slice(1) + ' SOS sent — emergency response has been alerted',
          ),
        },
      ),
      () => toast('error', 'Location permission is required for SOS'),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 2_000 },
    );
  };

  // DeviceMotion high-G impact telemetry listener when Guardian AI is armed
  useEffect(() => {
    if (!guardianActive || emergency) return;
    const onMotion = (event: DeviceMotionEvent) => {
      const acc = event.accelerationIncludingGravity;
      if (!acc || acc.x == null || acc.y == null || acc.z == null) return;
      const totalAccel = Math.sqrt(acc.x * acc.x + acc.y * acc.y + acc.z * acc.z);
      const gForce = Number((totalAccel / 9.81).toFixed(2));
      setLastGForce(gForce);
      if (gForce >= 3.8 && crashCountdown === null) {
        setScenario('accident');
        setCrashCountdown(10);
      }
    };
    window.addEventListener('devicemotion', onMotion);
    return () => window.removeEventListener('devicemotion', onMotion);
  }, [guardianActive, emergency, crashCountdown]);

  // Journey Mode countdown timer
  useEffect(() => {
    if (!guardianActive || journeySecondsLeft === null || emergency) return;
    if (journeySecondsLeft <= 0) {
      if (!triggeredRef.current) {
        triggeredRef.current = true;
        setGuardianActive(false);
        setJourneySecondsLeft(null);
        triggerWithScenario(scenario);
      }
      return;
    }
    const id = window.setTimeout(() => setJourneySecondsLeft((s) => (s != null ? s - 1 : null)), 1000);
    return () => window.clearTimeout(id);
  }, [guardianActive, journeySecondsLeft, emergency]);

  // Crash Detection 10-second cancellation window
  useEffect(() => {
    if (crashCountdown === null || emergency) return;
    if (crashCountdown <= 0) {
      setCrashCountdown(null);
      setGuardianActive(false);
      triggerWithScenario('accident');
      return;
    }
    const id = window.setTimeout(() => setCrashCountdown((c) => (c != null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(id);
  }, [crashCountdown, emergency]);

  const currentStep = emergency ? STEPS.indexOf(emergency.status as (typeof STEPS)[number]) : -1;
  const locationAge = ambulanceLocation
    ? Math.max(0, Math.floor((now - Date.parse(ambulanceLocation.at)) / 1000))
    : null;
  const selectedScenario = SCENARIOS.find((item) => item.value === scenario)!;
  const SelectedIcon = selectedScenario.icon;

  return (
    <PageTransition>
      <PageHeader title="Emergency SOS & Guardian AI" subtitle="One-action emergency reporting, autonomous journey safety timer, and impact telemetry." />

      {!emergency && (
        <Card className="mb-6">
          <CardHeader title="What happened?" subtitle="Choose the emergency type before sending SOS." />
          <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-4">
            {SCENARIOS.map((item) => {
              const Icon = item.icon;
              const active = item.value === scenario;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setScenario(item.value)}
                  className={cn(
                    'rounded-2xl border p-4 text-left transition',
                    active
                      ? 'border-danger-400 bg-danger-50/70 shadow-sm dark:border-danger-800 dark:bg-danger-950/30'
                      : 'border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20',
                  )}
                >
                  <div className="flex items-center gap-3">
                    <div className={cn(
                      'flex h-10 w-10 items-center justify-center rounded-xl',
                      active ? 'bg-danger-100 text-danger-700 dark:bg-danger-900/60 dark:text-danger-300' : 'bg-slate-100 text-slate-500 dark:bg-surface-dark-muted',
                    )}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <div>
                      <p className="font-semibold">{item.label}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{item.hint}</p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {!emergency && (
        <Card className="mb-6 border-brand-200/80 dark:border-brand-900/60">
          <CardHeader
            title="Guardian AI — Proactive Journey & Impact Protection"
            subtitle="Monitors accelerometer G-force telemetry and runs a dead-man's safety check-in timer while you travel."
            action={<Badge tone={guardianActive ? 'success' : 'neutral'}>{guardianActive ? 'ARMED' : 'STANDBY'}</Badge>}
          />
          <div className="grid gap-4 p-5 lg:grid-cols-[1.2fr_0.8fr]">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Check-in timer (minutes):
                  <select
                    value={journeyMinutes}
                    disabled={guardianActive}
                    onChange={(e) => setJourneyMinutes(Number(e.target.value))}
                    className="ml-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-sm dark:border-white/15 dark:bg-slate-900"
                  >
                    {[5, 10, 15, 30, 45, 60].map((m) => (
                      <option key={m} value={m}>{m} min</option>
                    ))}
                  </select>
                </label>

                {!guardianActive ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      triggeredRef.current = false;
                      setGuardianActive(true);
                      setJourneySecondsLeft(journeyMinutes * 60);
                      toast('info', `Guardian AI armed for ${journeyMinutes} minutes`);
                    }}
                  >
                    <IoPulseOutline className="mr-1.5 h-4 w-4" /> Start Guardian Journey
                  </Button>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="success"
                      onClick={() => {
                        setGuardianActive(false);
                        setJourneySecondsLeft(null);
                        setCrashCountdown(null);
                        toast('success', 'Safety check-in confirmed — Guardian timer disarmed');
                      }}
                    >
                      I Arrived Safely (Disarm)
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setLastGForce(4.6);
                        setScenario('accident');
                        setCrashCountdown(10);
                      }}
                    >
                      Simulate High-G Impact (4.6G)
                    </Button>
                  </>
                )}
              </div>

              {guardianActive && journeySecondsLeft !== null && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Auto-SOS triggers in <span className="font-mono font-semibold text-brand-600 dark:text-brand-400">
                    {Math.floor(journeySecondsLeft / 60)}m {String(journeySecondsLeft % 60).padStart(2, '0')}s
                  </span> unless you check in · Live sensor telemetry: <span className="font-mono">{lastGForce.toFixed(2)}G</span>
                </p>
              )}
            </div>

            {crashCountdown !== null && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-danger-300 bg-danger-50 p-4 dark:border-danger-800 dark:bg-danger-950/50">
                <div className="flex items-center gap-3">
                  <IoWarningOutline className="h-7 w-7 shrink-0 text-danger-600" />
                  <div>
                    <p className="text-sm font-bold text-danger-800 dark:text-danger-200">
                      Severe Impact Detected ({lastGForce.toFixed(1)}G)
                    </p>
                    <p className="text-xs text-danger-700 dark:text-danger-300">
                      Dispatching Accident SOS in {crashCountdown}s unless cancelled.
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setCrashCountdown(null);
                    setLastGForce(1.0);
                    toast('info', 'Crash alert cancelled');
                  }}
                >
                  I'm OK — Cancel
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="flex flex-col items-center justify-center gap-6 p-10 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-danger-600 dark:text-danger-400">
            {emergency ? 'Emergency active' : selectedScenario.label + ' SOS'}
          </p>
          <button
            onClick={() => triggerWithScenario()}
            disabled={sos.isPending || !!emergency}
            aria-label={'Trigger ' + selectedScenario.label + ' emergency SOS'}
            className="flex h-44 w-44 items-center justify-center rounded-full bg-gradient-to-br from-red-500 to-red-700 text-white shadow-2xl transition-transform hover:scale-105 active:scale-95 animate-sos-ring disabled:opacity-60"
          >
            <span className="flex flex-col items-center gap-1">
              <SelectedIcon className="h-10 w-10" />
              <span className="text-xl font-bold tracking-widest">{sos.isPending ? 'SENDING…' : 'SOS'}</span>
            </span>
          </button>
          <p className="max-w-xs text-sm text-slate-500 dark:text-slate-400">
            Your current GPS position is sent to the authorized emergency dispatch network. For immediate danger, also use the appropriate local emergency telephone service.
          </p>
          {(profile?.emergency_contacts ?? []).length > 0 && (
            <div className="w-full rounded-xl bg-surface-muted p-4 text-left dark:bg-surface-dark-muted">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Emergency contacts</p>
              {profile!.emergency_contacts.map((c, i) => (
                <p key={i} className="mt-1.5 text-sm">
                  {c.name} · {c.relation} · <a className="text-brand-600" href={'tel:' + c.phone}>{c.phone}</a>
                </p>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Response status" subtitle={emergency ? 'Event ' + emergency.id.slice(0, 8) + '…' : 'No active event'} />
          <div className="p-5">
            {!emergency && <EmptyState title="No active emergency" hint="Your SOS status and responder assignment will appear here when a request is active." />}
            {emergency && (
              <>
                <div className="mb-5 rounded-2xl bg-surface-muted p-4 dark:bg-surface-dark-muted">
                  <p className="text-sm font-semibold capitalize">{emergency.type} emergency</p>
                  <p className="mt-1 text-xs text-muted-foreground">The response network may involve multiple agencies depending on the incident type.</p>
                </div>
                <ol className="space-y-4">
                  {STEPS.map((step, i) => (
                    <li key={step} className="flex items-center gap-3">
                      <span className={cn(
                        'flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold',
                        i <= currentStep ? 'bg-success text-white' : 'bg-slate-100 text-slate-400 dark:bg-surface-dark-muted',
                      )}>
                        {i <= currentStep ? <IoCheckmarkCircle className="h-4 w-4" /> : i + 1}
                      </span>
                      <span className={cn('text-sm capitalize', i <= currentStep ? 'font-medium' : 'text-slate-400')}>
                        {step.replace('_', ' ')}
                      </span>
                    </li>
                  ))}
                </ol>

                {(agencyResponse.data ?? []).length > 0 && (
                  <div className="mt-5 rounded-2xl border border-slate-200 p-4 dark:border-white/10">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-semibold">Multi-agency response</p>
                        <p className="text-xs text-muted-foreground">Status shared from the authorized incident network.</p>
                      </div>
                    </div>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {agencyResponse.data!.map((item) => (
                        <div key={item.dispatch_id} className="rounded-xl bg-surface-muted p-3 dark:bg-surface-dark-muted">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium capitalize">{item.agency_type === 'ems' ? 'EMS' : item.agency_type}</span>
                            <span className={cn(
                              'text-xs font-semibold uppercase',
                              ['acknowledged','en_route','on_scene','completed'].includes(item.status) ? 'text-success' :
                              ['declined','timed_out','cancelled'].includes(item.status) ? 'text-warning-600' : 'text-info-600',
                            )}>
                              {item.status.replace('_',' ')}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">{item.agency_name}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {emergency.assigned_ambulance_id && (
                  <div className="mt-5 space-y-3 rounded-2xl border border-brand-200 bg-brand-50/60 p-4 text-brand-800 dark:border-brand-900 dark:bg-brand-950/30 dark:text-brand-200">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <IoNavigateOutline /> Ambulance assigned
                    </div>
                    {ambulanceLocation ? (
                      <div className="rounded-xl bg-white/70 p-3 dark:bg-slate-950/30">
                        <div className="flex items-center gap-2 text-xs font-semibold">
                          <IoLocationOutline /> Live GPS
                          <span className="ml-auto font-normal text-slate-500 dark:text-slate-400">
                            {locationAge != null && locationAge < 20 ? 'live' : locationAge != null ? locationAge + 's old' : ''}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-xs">{ambulanceLocation.lat.toFixed(5)}, {ambulanceLocation.lng.toFixed(5)}</p>
                        <a
                          className="mt-2 inline-flex text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300"
                          href={'https://www.google.com/maps/search/?api=1&query=' + ambulanceLocation.lat + ',' + ambulanceLocation.lng}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open ambulance location
                        </a>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">Waiting for the driver's first GPS sample.</p>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </Card>
      </div>
    </PageTransition>
  );
}
