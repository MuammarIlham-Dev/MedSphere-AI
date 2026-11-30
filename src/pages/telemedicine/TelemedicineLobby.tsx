import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Video, Clock, CalendarDays, ShieldCheck, Mic, Camera, RefreshCw } from 'lucide-react';
import { PageHeader, EmptyState, Skeleton } from '@/components/ui/KpiCard';
import { PageTransition } from '@/components/transitions/PageTransition';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Input';
import { useVideoAppointments } from '@/hooks/queries/useTelemedicineQueries';
import { useAuthStore } from '@/stores/authStore';
import { formatTime } from '@/lib/utils';
import type { Appointment } from '@/types';

function joinWindow(appointment: Appointment) {
  const now = Date.now();
  const start = new Date(appointment.scheduled_at).getTime();
  const end = start + appointment.duration_min * 60_000;
  return now >= start - 15 * 60_000 && now <= end + 60 * 60_000;
}

interface DeviceOption {
  deviceId: string;
  label: string;
}

export default function TelemedicineLobby() {
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.profile?.role);
  const { data, isLoading, isError } = useVideoAppointments();
  const appointments = useMemo(
    () => (data ?? []).filter((a) => ['confirmed', 'checked_in', 'in_progress'].includes(a.status)),
    [data],
  );

  // Pre-Call Camera & Mic Device Check state
  const [cameras, setCameras] = useState<DeviceOption[]>([]);
  const [mics, setMics] = useState<DeviceOption[]>([]);
  const [selectedCam, setSelectedCam] = useState('');
  const [selectedMic, setSelectedMic] = useState('');
  const [testingActive, setTestingActive] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [mediaSupported] = useState(
    () => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.enumerateDevices),
  );

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const audioMeterLabelId = useId();

  const stopTest = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (mountedRef.current) {
      setTestingActive(false);
      setAudioLevel(0);
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!mediaSupported) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!mountedRef.current) return;
      const cams = devices
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({ deviceId: d.deviceId, label: d.label || `Camera ${idx + 1}` }));
      const inputs = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${idx + 1}` }));
      setCameras(cams);
      setMics(inputs);
      setSelectedCam((prev) => (prev && cams.some((c) => c.deviceId === prev) ? prev : cams[0]?.deviceId ?? ''));
      setSelectedMic((prev) => (prev && inputs.some((m) => m.deviceId === prev) ? prev : inputs[0]?.deviceId ?? ''));
    } catch (err) {
      if (mountedRef.current) {
        setDeviceError(err instanceof Error ? err.message : 'Unable to list media devices');
      }
    }
  }, [mediaSupported]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshDevices();
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    md?.addEventListener?.('devicechange', refreshDevices);
    return () => {
      mountedRef.current = false;
      md?.removeEventListener?.('devicechange', refreshDevices);
      stopTest();
    };
  }, [refreshDevices, stopTest]);

  const startTest = async (camOverride?: string, micOverride?: string) => {
    if (!mediaSupported || !navigator.mediaDevices?.getUserMedia) {
      setDeviceError('Media devices are not supported in this browser.');
      return;
    }
    stopTest();
    setDeviceError(null);
    const camId = camOverride ?? selectedCam;
    const micId = micOverride ?? selectedMic;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: camId ? { deviceId: { exact: camId } } : true,
        audio: micId ? { deviceId: { exact: micId } } : true,
      });

      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setTestingActive(true);

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx && stream.getAudioTracks().length > 0) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const buffer = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          if (!mountedRef.current || !streamRef.current) return;
          analyser.getByteTimeDomainData(buffer);
          let sumSq = 0;
          for (let i = 0; i < buffer.length; i += 1) {
            const norm = ((buffer[i] ?? 128) - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / buffer.length);
          const pct = Math.min(100, Math.round(rms * 260));
          setAudioLevel(pct);
          rafRef.current = window.requestAnimationFrame(tick);
        };
        rafRef.current = window.requestAnimationFrame(tick);
      }

      await refreshDevices();
    } catch (err) {
      stopTest();
      const message =
        err instanceof Error
          ? err.name === 'NotAllowedError'
            ? 'Camera or microphone permission was denied. Allow access in browser settings to test your devices.'
            : err.message
          : 'Unable to access camera or microphone';
      setDeviceError(message);
    }
  };

  const enterRoom = (appointmentId: string) => {
    stopTest();
    navigate('/app/consult/' + appointmentId);
  };

  return (
    <PageTransition>
      <div className="mx-auto max-w-5xl">
        <PageHeader
          title="Telemedicine"
          subtitle="Secure appointment-linked video consultations. Room access is limited to the patient and assigned doctor."
        />
        <div className="mb-6 rounded-2xl border border-brand-100 bg-brand-50 p-4 text-sm text-brand-800 dark:border-brand-900/40 dark:bg-brand-950/30 dark:text-brand-200">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" />
            <p>
              The consultation room opens 15 minutes before the scheduled time and remains available for up to 60 minutes after the scheduled end.
            </p>
          </div>
        </div>

        <Card className="mb-6">
          <CardHeader
            title="Pre-Call Camera & Mic Device Check"
            subtitle="Verify your camera preview and microphone audio level before joining the call. Streams stop automatically when you enter the room."
            action={
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => void refreshDevices()}>
                  <RefreshCw className="h-4 w-4" /> Refresh Devices
                </Button>
                {testingActive ? (
                  <Button type="button" size="sm" variant="danger" onClick={stopTest}>
                    Stop Test Stream
                  </Button>
                ) : (
                  <Button type="button" size="sm" disabled={!mediaSupported} onClick={() => void startTest()}>
                    Start Device Test
                  </Button>
                )}
              </div>
            }
          />
          <div className="grid gap-6 p-5 md:grid-cols-2">
            <div className="space-y-4">
              {!mediaSupported && (
                <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                  Browser media device enumeration is unavailable in this environment.
                </p>
              )}
              {deviceError && (
                <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                  {deviceError}
                </p>
              )}
              <Select
                label={`Camera (${cameras.length} detected)`}
                value={selectedCam}
                onChange={(e) => {
                  const nextCam = e.target.value;
                  setSelectedCam(nextCam);
                  if (testingActive) void startTest(nextCam, selectedMic);
                }}
              >
                {cameras.length === 0 && <option value="">Default camera</option>}
                {cameras.map((cam) => (
                  <option key={cam.deviceId} value={cam.deviceId}>
                    {cam.label}
                  </option>
                ))}
              </Select>
              <Select
                label={`Microphone (${mics.length} detected)`}
                value={selectedMic}
                onChange={(e) => {
                  const nextMic = e.target.value;
                  setSelectedMic(nextMic);
                  if (testingActive) void startTest(selectedCam, nextMic);
                }}
              >
                {mics.length === 0 && <option value="">Default microphone</option>}
                {mics.map((mic) => (
                  <option key={mic.deviceId} value={mic.deviceId}>
                    {mic.label}
                  </option>
                ))}
              </Select>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                  <span id={audioMeterLabelId} className="inline-flex items-center gap-1.5 font-medium">
                    <Mic className="h-3.5 w-3.5" /> Microphone Input Level
                  </span>
                  <span>{testingActive ? `${audioLevel}%` : 'Inactive'}</span>
                </div>
                <div
                  role="meter"
                  aria-labelledby={audioMeterLabelId}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={audioLevel}
                  className="h-3 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-surface-dark-muted"
                >
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-[width] duration-75"
                    style={{ width: `${audioLevel}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-900 dark:border-white/10">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                aria-label="Local camera test preview"
                className={testingActive ? 'h-full w-full object-cover' : 'hidden'}
              />
              {!testingActive && (
                <div className="flex flex-col items-center gap-2 px-4 text-center text-slate-400">
                  <Camera className="h-8 w-8" />
                  <p className="text-xs">Click &ldquo;Start Device Test&rdquo; to preview your camera and test mic audio.</p>
                </div>
              )}
            </div>
          </div>
        </Card>

        {isLoading && <div className="space-y-4">{[1, 2, 3].map((n) => <Skeleton key={n} className="h-32 w-full rounded-2xl" />)}</div>}
        {isError && <EmptyState title="Telemedicine appointments unavailable" hint="The appointment roster could not be loaded." />}
        {!isLoading && !isError && appointments.length === 0 && (
          <EmptyState
            title="No active video consultations"
            hint={role === 'doctor' ? 'Confirmed video appointments will appear here.' : 'Book a video consultation to see it here.'}
          />
        )}
        <div className="space-y-4">
          {appointments.map((appointment) => {
            const open = joinWindow(appointment);
            const patientName = appointment.patient_name ?? 'Patient';
            const doctorName = appointment.doctor_name ?? 'Assigned doctor';
            const title = role === 'doctor' ? patientName : 'Dr. ' + doctorName;
            return (
              <Card key={appointment.id} className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-300">
                    <Video className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-white">{title}</p>
                    <p className="mt-1 text-sm text-brand-600 dark:text-brand-400">{appointment.specialty ?? 'Clinical consultation'}</p>
                    <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5" />
                        {new Date(appointment.scheduled_at).toLocaleDateString('en-US', { timeZone: 'Asia/Dhaka', month: 'short', day: 'numeric' })}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        {formatTime(appointment.scheduled_at)}
                      </span>
                      <Badge tone="info">{appointment.status.replace('_', ' ')}</Badge>
                    </div>
                  </div>
                </div>
                <Button type="button" size="sm" disabled={!open} onClick={() => enterRoom(appointment.id)}>
                  <Video className="h-4 w-4" />
                  {open ? 'Enter secure room' : 'Room not open'}
                </Button>
              </Card>
            );
          })}
        </div>
      </div>
    </PageTransition>
  );
}