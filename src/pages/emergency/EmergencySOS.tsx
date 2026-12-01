import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { EmptyState, PageHeader } from '@/components/ui/KpiCard';
import { PageTransition } from '@/components/transitions/PageTransition';
import { cn } from '@/lib/utils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IoMedkitOutline,
  IoNavigateOutline,
  IoCheckmarkCircle,
  IoLocationOutline,
  IoFlameOutline,
  IoCarOutline,
  IoShieldCheckmarkOutline,
  IoPulseOutline,
  IoWarningOutline,
  IoVolumeMuteOutline,
  IoHeartOutline,
  IoCallOutline,
  IoCloudOfflineOutline,
  IoCloseCircleOutline,
} from 'react-icons/io5';
import {
  useSOS,
  useActiveEmergency,
  useAmbulanceTrack,
  useCancelMyEmergency,
  useSetEmergencySilentMode,
} from '@/hooks/queries/useEmergencyQueries';
import { useMyEmergencyAgencyResponse } from '@/hooks/queries/useEmergencyAgencyQueries';
import { usePatientClinicalProfile } from '@/hooks/queries/useEhrQueries';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import {
  clearOfflineMedicalId,
  loadOfflineMedicalId,
  saveOfflineMedicalId,
  type OfflineMedicalIdSnapshot,
} from '@/lib/offlineMedicalId';

const STEPS = ['active', 'dispatched', 'on_scene', 'transporting', 'arrived', 'resolved'] as const;
const AGENCY_STEPS = ['active', 'dispatched', 'on_scene', 'resolved'] as const;

const SCENARIOS = [
  { value: 'medical', label: 'Medical', icon: IoMedkitOutline, hint: 'Illness, injury, urgent medical help' },
  { value: 'accident', label: 'Accident', icon: IoCarOutline, hint: 'Road or other serious accident' },
  { value: 'fire', label: 'Fire', icon: IoFlameOutline, hint: 'Fire or immediate fire danger' },
  { value: 'police', label: 'Police', icon: IoShieldCheckmarkOutline, hint: 'Crime, violence, immediate safety threat' },
] as const;

type ScenarioType = (typeof SCENARIOS)[number]['value'];

const FIRST_AID_GUIDES: Record<ScenarioType, {
  title: string;
  steps: string[];
  avoid: string;
}> = {
  medical: {
    title: 'Cardiac, Unresponsive & Acute Medical Triage',
    steps: [
      'Check responsiveness & breathing for no more than 10 seconds.',
      'If unresponsive and not breathing normally, start Hands-Only CPR at 110 BPM (center of chest, 5–6 cm depth, full recoil).',
      'If breathing normally while unconscious, place in side-lying recovery position and keep airway clear.',
      'For severe bleeding, apply continuous firm direct pressure with clean cloth.',
    ],
    avoid: 'Do NOT give food, water, or oral pills to an unconscious or drowsy person.',
  },
  accident: {
    title: 'Trauma, Road Crash & Spinal Immobilization',
    steps: [
      'Turn on hazard lights / secure the perimeter before approaching traffic.',
      'Keep head and neck aligned still; reassure the injured person not to sit up.',
      'Control arterial/heavy bleeding using direct pressure; apply tourniquet high above limb bleed only if life-threatening bleed persists.',
      'Keep patient warm with jacket/blanket to prevent hypothermia shock.',
    ],
    avoid: 'Do NOT remove an embedded object or motorcycle helmet unless airway is blocked.',
  },
  fire: {
    title: 'Smoke Inhalation & Thermal Burn First Aid',
    steps: [
      'Stay low below rising smoke layer; cover nose/mouth with damp cloth and evacuate immediately.',
      'If clothing catches fire: Stop, Drop, and Roll while smothering flames.',
      'Cool thermal burns under cool (not ice-cold) running water for at least 20 minutes.',
      'Cover cooled burn loosely with clean cling film or sterile non-fluffy dressing.',
    ],
    avoid: 'Do NOT apply ice, toothpaste, butter, oil, or pop burn blisters.',
  },
  police: {
    title: 'Personal Safety & Discreet Protection Protocol',
    steps: [
      'Enable Silent SOS mode to mute alerts and share discreet text notes with dispatchers.',
      'Move behind locked doors or solid cover out of direct line of sight.',
      'Silence phone ringer/vibration and dim screen brightness.',
      'Share exact floor, room, or landmark details in the Silent SOS note when safe.',
    ],
    avoid: 'Do NOT confront armed threats or reveal your hiding location aloud.',
  },
};

const CPR_INTERVAL_MS = Math.round(60_000 / 110); // ~545ms -> 110 BPM

export default function EmergencySOS() {
  const profile = useAuthStore((s) => s.profile);
  const authStatus = useAuthStore((s) => s.status);
  const toast = useUiStore((s) => s.toast);
  const sos = useSOS();
  const cancelEmergency = useCancelMyEmergency();
  const updateSilentMode = useSetEmergencySilentMode();
  const { data: emergency } = useActiveEmergency();
  const { data: clinicalProfile } = usePatientClinicalProfile();
  const ambulanceLocation = useAmbulanceTrack(emergency?.assigned_ambulance_id ?? undefined);
  const agencyResponse = useMyEmergencyAgencyResponse(emergency?.id);

  const [scenario, setScenario] = useState<ScenarioType>('medical');
  const [silentMode, setSilentMode] = useState(false);
  const [silentNotes, setSilentNotes] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [firstAidOpen, setFirstAidOpen] = useState(false);
  const [cprActive, setCprActive] = useState(false);
  const [cprBeat, setCprBeat] = useState(false);
  const [cprCount, setCprCount] = useState(0);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [offlineSnapshot, setOfflineSnapshot] = useState<OfflineMedicalIdSnapshot | null>(() => loadOfflineMedicalId());
  const [now, setNow] = useState(() => Date.now());
  const audioCtxRef = useRef<AudioContext | null>(null);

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

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Sync non-secret Medical ID snapshot when signed in & online; clear on sign-out.
  useEffect(() => {
    if (authStatus === 'signedOut') {
      clearOfflineMedicalId();
      setOfflineSnapshot(null);
      return;
    }
    if (!profile || !isOnline) return;
    const saved = saveOfflineMedicalId({
      digital_health_id: profile.digital_health_id,
      full_name: profile.full_name,
      blood_group: profile.blood_group,
      allergies: clinicalProfile?.allergies ?? [],
      chronic_conditions: clinicalProfile?.chronic_conditions ?? [],
      emergency_contacts: profile.emergency_contacts ?? [],
    });
    if (saved) setOfflineSnapshot(saved);
  }, [authStatus, profile, clinicalProfile, isOnline]);

  // 110 BPM CPR Metronome Loop
  useEffect(() => {
    if (!cprActive) {
      setCprBeat(false);
      return;
    }
    const playTick = () => {
      setCprBeat((prev) => !prev);
      setCprCount((c) => c + 1);
      if (silentMode) return;
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx();
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') void ctx.resume();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.07);
      } catch {
        // Ignore audio restrictions in browsers without audio gestures.
      }
    };
    const id = window.setInterval(playTick, CPR_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [cprActive, silentMode]);

  const triggerWithScenario = useCallback((overrideScenario?: ScenarioType) => {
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
          silentMode,
          notes: silentNotes.trim() || undefined,
        },
        {
          onSuccess: () => toast(
            'success',
            silentMode
              ? 'Silent SOS sent discreetly — responders notified without device audio.'
              : `${activeScenario.charAt(0).toUpperCase() + activeScenario.slice(1)} SOS sent — emergency response has been alerted`,
          ),
        },
      ),
      () => toast('error', 'Location permission is required for SOS'),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 2_000 },
    );
  }, [emergency, profile?.city, scenario, silentMode, silentNotes, sos, toast]);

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
  }, [guardianActive, journeySecondsLeft, emergency, scenario, triggerWithScenario]);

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
  }, [crashCountdown, emergency, triggerWithScenario]);

  const agencyItems = useMemo(() => agencyResponse.data ?? [], [agencyResponse.data]);
  const isNonAmbulanceIncident = Boolean(
    emergency && ['fire', 'police'].includes(emergency.type) && !emergency.assigned_ambulance_id,
  );
  const activeSteps: readonly string[] = isNonAmbulanceIncident ? AGENCY_STEPS : STEPS;
  const hasCommittedAgency = agencyItems.some((item) =>
    ['acknowledged', 'en_route', 'on_scene', 'completed'].includes(item.status),
  );
  const derivedAgencyStatus: 'dispatched' | 'on_scene' | null = agencyItems.some((item) =>
    ['on_scene', 'completed'].includes(item.status),
  )
    ? 'on_scene'
    : agencyItems.some((item) => ['acknowledged', 'en_route'].includes(item.status))
      ? 'dispatched'
      : null;
  const emergencyStep = emergency ? activeSteps.indexOf(emergency.status) : -1;
  const agencyStep = derivedAgencyStatus ? activeSteps.indexOf(derivedAgencyStatus) : -1;
  const currentStep = Math.max(emergencyStep, agencyStep);
  const locationAge = ambulanceLocation
    ? Math.max(0, Math.floor((now - Date.parse(ambulanceLocation.at)) / 1000))
    : null;
  const activeScenarioType: ScenarioType = (emergency?.type as ScenarioType) || scenario;
  const selectedScenario = SCENARIOS.find((item) => item.value === scenario)!;
  const SelectedIcon = selectedScenario.icon;
  const firstAid = FIRST_AID_GUIDES[activeScenarioType] ?? FIRST_AID_GUIDES.medical;

  const smsFallbackBody = useMemo(() => {
    const blood = offlineSnapshot?.blood_group ?? profile?.blood_group ?? 'Unknown';
    const dhi = offlineSnapshot?.digital_health_id ?? profile?.digital_health_id ?? 'N/A';
    const allergies = (offlineSnapshot?.allergies ?? []).join(', ') || 'None';
    return `EMERGENCY SOS (${scenario.toUpperCase()}): Need urgent help. Name: ${offlineSnapshot?.full_name ?? profile?.full_name ?? 'Citizen'} | DHI: ${dhi} | Blood: ${blood} | Allergies: ${allergies}`;
  }, [offlineSnapshot, profile, scenario]);

  return (
    <PageTransition>
      <PageHeader
        title="Emergency SOS & Guardian AI"
        subtitle="One-action emergency reporting, Silent SOS, bystander CPR/first-aid guide, and offline Medical ID fallback."
      />

      {!isOnline && (
        <Card className="mb-6 border-danger-300 bg-danger-50/70 dark:border-danger-800 dark:bg-danger-950/30">
          <div className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-danger-800 dark:text-danger-200 font-bold">
                <IoCloudOfflineOutline className="h-5 w-5" />
                Offline Emergency Fallback Active
              </div>
              <Badge tone="danger">NO INTERNET</Badge>
            </div>
            <p className="text-xs text-danger-700 dark:text-danger-300">
              Live data SOS requires connectivity. Use cellular voice or SMS immediately and show your cached Medical ID below to bystanders or paramedics.
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href="tel:999"
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-red-700"
              >
                <IoCallOutline /> Call 999 Emergency
              </a>
              <a
                href={`sms:999?body=${encodeURIComponent(smsFallbackBody)}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3.5 py-2 text-sm font-semibold text-red-700 dark:bg-slate-900 dark:text-red-200"
              >
                SMS 999 with Medical ID
              </a>
              <a
                href="/offline.html"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Open Offline Card
              </a>
            </div>
            {offlineSnapshot && (
              <div className="rounded-xl bg-white/80 p-3 text-xs dark:bg-slate-900/70">
                <p className="font-semibold">
                  Cached Medical ID: {offlineSnapshot.full_name} · DHI {offlineSnapshot.digital_health_id} · Blood{' '}
                  <span className="font-bold text-red-600">{offlineSnapshot.blood_group ?? 'Unknown'}</span>
                </p>
                {offlineSnapshot.allergies.length > 0 && (
                  <p className="mt-1 text-red-700 dark:text-red-300">
                    Allergies: {offlineSnapshot.allergies.join(', ')}
                  </p>
                )}
                {offlineSnapshot.emergency_contacts.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {offlineSnapshot.emergency_contacts.map((c, idx) => (
                      <a
                        key={idx}
                        href={`sms:${c.phone.replace(/[^0-9+*#]/g, '')}?body=${encodeURIComponent(smsFallbackBody)}`}
                        className="rounded-lg border border-brand-300 px-2.5 py-1 font-medium text-brand-700 dark:text-brand-300"
                      >
                        SMS {c.name} ({c.phone})
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>
      )}

      {!emergency && (
        <Card className="mb-6">
          <CardHeader title="What happened?" subtitle="Choose the emergency type and optional discreet Silent SOS mode." />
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
                      ? 'border-red-500 bg-red-50/80 ring-2 ring-red-500/20 shadow-sm dark:border-red-500 dark:bg-red-950/40'
                      : 'border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20',
                  )}
                >
                  <div className="flex items-center gap-3">
                    <div className={cn(
                      'flex h-10 w-10 items-center justify-center rounded-xl',
                      active ? 'bg-red-100 text-red-700 dark:bg-red-900/60 dark:text-red-300' : 'bg-slate-100 text-slate-500 dark:bg-surface-dark-muted',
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
          <div className="border-t border-slate-100 px-5 py-4 dark:border-white/5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={silentMode}
                  onChange={(e) => setSilentMode(e.target.checked)}
                />
                <IoVolumeMuteOutline className="h-4 w-4 text-amber-600" />
                <span>Silent SOS (Discreet Mode)</span>
                <Badge tone={silentMode ? 'warning' : 'neutral'}>{silentMode ? 'SILENT' : 'AUDIBLE'}</Badge>
              </label>
              <input
                type="text"
                aria-label="Brief emergency note for dispatchers"
                value={silentNotes}
                onChange={(e) => setSilentNotes(e.target.value)}
                maxLength={500}
                placeholder="Optional note (e.g., Floor 3 Apt 3B, cannot speak aloud, chest tightness)"
                className="flex-1 rounded-xl border border-slate-300 bg-surface px-3 py-2 text-sm dark:border-white/15 dark:bg-surface-dark-muted"
              />
            </div>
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
                    onClick={async () => {
                      const MotionCtor = typeof window !== 'undefined'
                        ? (window.DeviceMotionEvent as unknown as {
                            requestPermission?: () => Promise<'granted' | 'denied'>;
                          } | undefined)
                        : undefined;
                      if (MotionCtor && typeof MotionCtor.requestPermission === 'function') {
                        try {
                          const perm = await MotionCtor.requestPermission();
                          if (perm !== 'granted') {
                            toast('error', 'Motion sensor permission denied — crash detection unavailable');
                            return;
                          }
                        } catch {
                          toast('error', 'Unable to request motion sensor permission');
                          return;
                        }
                      }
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
            {emergency ? 'Emergency active' : `${selectedScenario.label} ${silentMode ? 'Silent ' : ''}SOS`}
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
            Your current GPS position and emergency Medical ID are shared only with authorized dispatchers &amp; assigned responders.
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
          <div className="w-full rounded-xl border border-slate-200 p-3 text-left text-xs dark:border-white/10">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Offline Medical ID Cache: {offlineSnapshot ? `Synced (${offlineSnapshot.blood_group ?? 'No blood group'})` : 'Not cached'}
              </span>
              <div className="flex gap-2">
                {offlineSnapshot && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      clearOfflineMedicalId();
                      setOfflineSnapshot(null);
                      toast('info', 'Offline Medical ID cleared from device');
                    }}
                  >
                    Clear Offline ID
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Response status"
            subtitle={emergency ? 'Event ' + emergency.id.slice(0, 8) + '…' : 'No active event'}
            action={
              emergency?.silent_mode && <Badge tone="warning">SILENT SOS</Badge>
            }
          />
          <div className="p-5">
            {!emergency && <EmptyState title="No active emergency" hint="Your SOS status and responder assignment will appear here when a request is active." />}
            {emergency && (
              <>
                <div className="mb-5 rounded-2xl bg-surface-muted p-4 dark:bg-surface-dark-muted">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold capitalize">{emergency.type} emergency</p>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={updateSilentMode.isPending}
                        onClick={() =>
                          updateSilentMode.mutate({
                            emergencyId: emergency.id,
                            silent: !emergency.silent_mode,
                            notes: emergency.emergency_notes ?? (silentNotes.trim() || undefined),
                          })
                        }
                      >
                        <IoVolumeMuteOutline />
                        {emergency.silent_mode ? 'Disable Silent' : 'Switch to Silent'}
                      </Button>
                    </div>
                  </div>
                  {emergency.emergency_notes && (
                    <p className="mt-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      Note to dispatchers: {emergency.emergency_notes}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    Your emergency Medical ID (blood group, allergies, chronic conditions, ICE contacts) is shared securely with assigned responders.
                  </p>
                </div>

                {emergency.status === 'active' && !hasCommittedAgency && (
                  <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-950/30">
                    {!confirmCancel ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-amber-900 dark:text-amber-200">
                          Triggered by mistake? Cancel before a unit is dispatched.
                        </span>
                        <Button size="sm" variant="danger" onClick={() => setConfirmCancel(true)}>
                          <IoCloseCircleOutline /> Cancel Accidental SOS
                        </Button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-amber-900 dark:text-amber-100">
                          Confirm cancelling this active SOS alert?
                        </p>
                        <input
                          type="text"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder="Reason (e.g., Accidental pocket trigger)"
                          className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs dark:bg-slate-900"
                        />
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="danger"
                            loading={cancelEmergency.isPending}
                            onClick={() => {
                              cancelEmergency.mutate(
                                { emergencyId: emergency.id, reason: cancelReason || 'Accidental SOS trigger' },
                                {
                                  onSuccess: () => {
                                    setConfirmCancel(false);
                                    setCancelReason('');
                                  },
                                },
                              );
                            }}
                          >
                            Confirm Cancel SOS
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => setConfirmCancel(false)}>
                            Keep SOS Active
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <ol aria-label="Emergency response steps" className="space-y-4">
                  {activeSteps.map((step, i) => (
                    <li
                      key={step}
                      data-step-complete={i <= currentStep ? 'true' : 'false'}
                      className="flex items-center gap-3"
                    >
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

      {/* Interactive Bystander First-Aid & 110 BPM CPR Guide */}
      <Card className="mt-6">
        <CardHeader
          title={`Bystander First-Aid & 110 BPM CPR Guide (${activeScenarioType.toUpperCase()})`}
          subtitle="Immediate life-saving guidance while responders are en route"
          action={
            <Button size="sm" variant="secondary" onClick={() => setFirstAidOpen((o) => !o)}>
              {firstAidOpen ? 'Collapse Guide' : 'Open First-Aid Guide'}
            </Button>
          }
        />
        {(firstAidOpen || !!emergency) && (
          <div className="grid gap-5 p-5 lg:grid-cols-[1.2fr_0.8fr]">
            <div>
              <h4 className="text-sm font-semibold mb-2">{firstAid.title}</h4>
              <ol className="list-decimal pl-5 space-y-2 text-sm text-slate-700 dark:text-slate-200">
                {firstAid.steps.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>
              <div className="mt-3 rounded-xl border border-danger-200 bg-danger-50/70 p-3 text-xs font-medium text-danger-800 dark:border-danger-900 dark:bg-danger-950/30 dark:text-danger-200">
                {firstAid.avoid}
              </div>
            </div>
            <div className="rounded-2xl border border-brand-200 bg-brand-50/40 p-4 dark:border-brand-900/50 dark:bg-brand-950/20 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold flex items-center gap-1.5">
                    <IoHeartOutline className="text-red-600" /> 110 BPM CPR Metronome
                  </span>
                  <Badge tone={cprActive ? 'danger' : 'neutral'}>{cprActive ? 'ACTIVE · 110 BPM' : 'READY'}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Push hard &amp; fast in the center of the chest (5–6 cm deep). Follow 30 compressions : 2 breaths (or continuous compressions if untrained).
                </p>
              </div>
              <div className="flex items-center justify-center py-2">
                <div
                  className={cn(
                    'flex h-24 w-24 flex-col items-center justify-center rounded-full border-4 transition-transform duration-100',
                    cprActive
                      ? cprBeat
                        ? 'scale-110 border-red-600 bg-red-600 text-white'
                        : 'scale-95 border-red-400 bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-200'
                      : 'border-slate-300 bg-white text-slate-600 dark:border-white/20 dark:bg-slate-900 dark:text-slate-300',
                  )}
                >
                  <span className="text-lg font-extrabold">{cprCount}</span>
                  <span className="text-[10px] uppercase tracking-wider">Beats</span>
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  className="flex-1"
                  variant={cprActive ? 'danger' : 'primary'}
                  onClick={() => {
                    if (!cprActive) setCprCount(0);
                    setCprActive((v) => !v);
                  }}
                >
                  {cprActive ? 'Stop CPR Metronome' : 'Start 110 BPM CPR Guide'}
                </Button>
                {cprCount > 0 && (
                  <Button size="sm" variant="secondary" onClick={() => setCprCount(0)}>
                    Reset
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </Card>
    </PageTransition>
  );
}
