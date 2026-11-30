import { PageTransition } from '@/components/transitions/PageTransition';
import { PatientEhrModal } from '@/components/ehr/PatientEhrModal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { cn, formatDateTime, formatTime } from '@/lib/utils';
import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IoMicOutline, IoMicOffOutline, IoVideocamOutline, IoVideocamOffOutline,
  IoCallOutline, IoChatbubblesOutline, IoSendOutline, IoShieldCheckmarkOutline,
  IoDocumentTextOutline, IoCloseOutline, IoTextOutline,
} from 'react-icons/io5';
import { useChat } from '@/hooks/queries/useChatQueries';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { ehrService } from '@/services/ehr.service';
import { telemedicineService, type TelemedicineJoinContext } from '@/services/telemedicine.service';
import DailyIframe, { type DailyCall } from '@daily-co/daily-js';
import { DailyProvider, useDaily, useLocalSessionId, useParticipantIds, useVideoTrack, useAudioTrack } from '@daily-co/daily-react';

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  0?: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function DailyVideo({ id, isLocal }: { id: string; isLocal?: boolean }) {
  const videoTrack = useVideoTrack(id);
  const audioTrack = useAudioTrack(id);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (videoRef.current && videoTrack?.persistentTrack) {
      videoRef.current.srcObject = new MediaStream([videoTrack.persistentTrack]);
    }
  }, [videoTrack?.persistentTrack]);

  useEffect(() => {
    if (audioRef.current && audioTrack?.persistentTrack && !isLocal) {
      audioRef.current.srcObject = new MediaStream([audioTrack.persistentTrack]);
    }
  }, [audioTrack?.persistentTrack, isLocal]);

  return (
    <>
      {videoTrack?.persistentTrack ? (
        <video ref={videoRef} autoPlay playsInline muted={isLocal} className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-slate-800">
          <IoVideocamOffOutline className="h-12 w-12 text-slate-500" aria-hidden="true" />
        </div>
      )}
      {!isLocal && <audio ref={audioRef} autoPlay playsInline />}
    </>
  );
}

function CallInterface({ context }: { context: TelemedicineJoinContext }) {
  const callObject = useDaily();
  const localSessionId = useLocalSessionId();
  const remoteIds = useParticipantIds({ filter: 'remote' });
  const remoteId = remoteIds[0];
  const profile = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const [duration, setDuration] = useState(0);
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCamOn, setIsCamOn] = useState(true);
  const [showChat, setShowChat] = useState(true);
  const [showEhrPanel, setShowEhrPanel] = useState(false);
  const [ehrModalOpen, setEhrModalOpen] = useState(false);

  // Live Closed Captions state
  const [captionsOn, setCaptionsOn] = useState(false);
  const [captionsUnsupported, setCaptionsUnsupported] = useState(false);
  const [captionLines, setCaptionLines] = useState<string[]>([]);
  const [interimCaption, setInterimCaption] = useState('');
  const [captionError, setCaptionError] = useState<string | null>(null);
  const captionsOnRef = useRef(false);

  // Quick in-call note state (for doctors)
  const [quickDiagnosis, setQuickDiagnosis] = useState('');
  const [quickNotes, setQuickNotes] = useState('');
  const [quickCarePlan, setQuickCarePlan] = useState('');

  const [conversationId, setConversationId] = useState<string>();
  const [draft, setDraft] = useState('');
  const [online, setOnline] = useState(() => navigator.onLine);
  const [finished, setFinished] = useState(false);
  const { messages, send, typing, signalTyping, markRead, readBy } = useChat(conversationId);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const finalizedRef = useRef(false);

  const chatPanelId = useId();
  const chatHeadingId = useId();
  const chatInputId = useId();
  const chatTypingId = useId();
  const ehrPanelId = useId();
  const ehrHeadingId = useId();
  const captionsLabelId = useId();
  const quickDiagId = useId();
  const quickNotesId = useId();
  const quickPlanId = useId();

  const isDoctor = context.role === 'doctor';

  const encounterContext = useQuery({
    queryKey: ['encounter-context', context.appointmentId],
    queryFn: () => ehrService.encounterContext(context.appointmentId),
    enabled: isDoctor,
  });

  const safetyProfile = useQuery({
    queryKey: ['encounter-safety-profile', context.appointmentId],
    queryFn: () => ehrService.encounterSafetyProfile(context.appointmentId),
    enabled: isDoctor,
  });

  const patientRecords = useQuery({
    queryKey: ['ehr', encounterContext.data?.patient_id],
    queryFn: () => ehrService.records(encounterContext.data!.patient_id),
    enabled: isDoctor && Boolean(encounterContext.data?.patient_id) && showEhrPanel,
  });

  const saveQuickNote = useMutation({
    mutationFn: () =>
      telemedicineService.saveInCallNote({
        appointmentId: context.appointmentId,
        diagnosis: quickDiagnosis,
        notes: quickNotes,
        carePlan: quickCarePlan,
      }),
    onSuccess: () => {
      toast('success', 'In-call clinical note saved to patient EHR');
      setQuickDiagnosis('');
      setQuickNotes('');
      setQuickCarePlan('');
      if (encounterContext.data?.patient_id) {
        void qc.invalidateQueries({ queryKey: ['ehr', encounterContext.data.patient_id] });
      }
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to save clinical note'),
  });

  useEffect(() => {
    if (!context.sessionId) return;
    let cancelled = false;
    void telemedicineService.markJoined(context.sessionId)
      .then(() => {
        if (!cancelled) {
          void qc.invalidateQueries({ queryKey: ['encounter-context', context.appointmentId] });
        }
      })
      .catch(() => undefined);
    void telemedicineService.conversation(context.appointmentId)
      .then((c) => { if (!cancelled) setConversationId(c.id); })
      .catch(() => undefined);
    const timer = window.setInterval(() => { void telemedicineService.heartbeat(context.sessionId); }, 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (!finalizedRef.current) void telemedicineService.leave(context.sessionId);
    };
  }, [context.sessionId, context.appointmentId, qc]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setDuration((d) => d + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (chatScrollRef.current) chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!showEhrPanel || ehrModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowEhrPanel(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showEhrPanel, ehrModalOpen]);

  // Live SpeechRecognition Closed Captions effect
  useEffect(() => {
    captionsOnRef.current = captionsOn;
    if (!captionsOn) {
      setInterimCaption('');
      setCaptionError(null);
      return;
    }

    const SpeechRec = getSpeechRecognitionCtor();
    if (!SpeechRec) {
      setCaptionsUnsupported(true);
      return;
    }

    setCaptionsUnsupported(false);
    setCaptionError(null);

    let disposed = false;
    let recognition: BrowserSpeechRecognition | null = null;
    let fatalError = false;

    try {
      recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = navigator.language || 'en-US';

      recognition.onresult = (event) => {
        if (disposed) return;
        let interim = '';
        const finals: string[] = [];
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = res?.[0]?.transcript?.trim();
          if (!text) continue;
          if (res?.isFinal) finals.push(text);
          else interim += (interim ? ' ' : '') + text;
        }
        if (finals.length > 0) {
          setCaptionLines((prev) => [...prev, ...finals].slice(-4));
        }
        setInterimCaption(interim);
      };

      recognition.onerror = (ev) => {
        if (disposed) return;
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          fatalError = true;
          setCaptionError('Microphone speech recognition permission was blocked by the browser.');
        } else if (ev.error && ev.error !== 'no-speech' && ev.error !== 'aborted') {
          setCaptionError(`Captioning notice: ${ev.error}`);
        }
      };

      recognition.onend = () => {
        if (!disposed && captionsOnRef.current && !fatalError) {
          try {
            recognition?.start();
          } catch {
            // Ignore restart race when recognition is already stopping
          }
        }
      };

      recognition.start();
    } catch {
      setCaptionsUnsupported(true);
    }

    return () => {
      disposed = true;
      if (recognition) {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        try {
          if (recognition.abort) recognition.abort();
          else recognition.stop();
        } catch {
          // Safe cleanup when already stopped
        }
      }
    };
  }, [captionsOn]);

  const leaveCall = async () => {
    if (finished) return;
    setFinished(true);
    finalizedRef.current = true;
    setCaptionsOn(false);
    await telemedicineService.leave(context.sessionId).catch(() => undefined);
    await callObject?.leave();
    callObject?.destroy();
    navigate(context.role === 'doctor' ? '/app/doctor' : '/app/appointments');
  };

  const endConsultation = async () => {
    if (context.role !== 'doctor' || finished) return;
    setFinished(true);
    finalizedRef.current = true;
    setCaptionsOn(false);
    await telemedicineService.end(context.sessionId);
    await callObject?.leave();
    callObject?.destroy();
    navigate('/app/doctor');
  };

  const toggleMic = () => {
    callObject?.setLocalAudio(!isMicOn);
    setIsMicOn((v) => !v);
  };

  const toggleCam = () => {
    callObject?.setLocalVideo(!isCamOn);
    setIsCamOn((v) => !v);
  };

  const submitChat = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    send.mutate(trimmed);
    setDraft('');
    signalTyping(false);
  };

  const othersRead = Object.values(readBy).sort().pop();
  const otherLabel = context.otherParticipantName || 'Participant';
  const canWriteNote =
    encounterContext.data?.appointment_status === 'checked_in'
    || encounterContext.data?.appointment_status === 'in_progress';

  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col gap-4 bg-slate-950 p-2 lg:flex-row lg:p-6">
      <div className="relative flex min-h-[55vh] flex-1 flex-col overflow-hidden rounded-3xl border border-slate-700/50 bg-slate-900 shadow-2xl">
        {remoteId ? (
          <DailyVideo id={remoteId} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-slate-400">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-slate-800 animate-pulse">
              <IoVideocamOutline className="h-8 w-8" aria-hidden="true" />
            </div>
            <p className="text-lg font-medium text-slate-200">Waiting for {otherLabel}</p>
            <p className="mt-1 max-w-md text-sm">
              You are inside the secure appointment room. The other participant can join from their own MedSphere account.
            </p>
          </div>
        )}

        <div className="absolute left-0 right-0 top-0 z-10 flex items-start justify-between bg-gradient-to-b from-slate-900/90 to-transparent p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-white/10 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-200">
              {isDoctor ? 'Doctor' : 'Patient'} · {Math.floor(duration / 60).toString().padStart(2, '0')}:{(duration % 60).toString().padStart(2, '0')}
            </span>
            <span className={cn('rounded-full px-3 py-1.5 text-xs', online ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300')}>
              {online ? 'Connection available' : 'Network offline'}
            </span>
          </div>
          <span className="flex items-center gap-1 rounded-full bg-slate-900/70 px-3 py-1.5 text-xs text-slate-300">
            <IoShieldCheckmarkOutline aria-hidden="true" /> Secure session
          </span>
        </div>

        {localSessionId && (
          <div className="absolute bottom-28 right-6 z-20 h-40 w-28 overflow-hidden rounded-2xl border-2 border-brand-500/50 bg-slate-800 shadow-2xl md:h-56 md:w-44">
            <DailyVideo id={localSessionId} isLocal />
            <div className="absolute bottom-2 left-2 rounded-lg bg-slate-900/70 px-2 py-1 text-[10px] text-white">You</div>
          </div>
        )}

        {captionsOn && (
          <div
            role="region"
            aria-labelledby={captionsLabelId}
            className="absolute bottom-24 left-4 right-4 z-25 mx-auto max-w-2xl rounded-2xl border border-white/15 bg-slate-950/90 px-4 py-2.5 text-sm text-white shadow-xl backdrop-blur"
          >
            <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-slate-300">
              <span id={captionsLabelId} className="font-semibold uppercase tracking-wide">
                Live Closed Captions
              </span>
              <div className="flex items-center gap-2">
                {!captionsUnsupported && (
                  <button
                    type="button"
                    onClick={() => { setCaptionLines([]); setInterimCaption(''); }}
                    className="rounded px-1.5 py-0.5 text-xs text-slate-300 hover:bg-white/10"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCaptionsOn(false)}
                  aria-label="Hide closed captions"
                  className="rounded px-1.5 py-0.5 text-xs text-slate-300 hover:bg-white/10"
                >
                  Hide
                </button>
              </div>
            </div>
            <div aria-live="polite" className="min-h-[1.5rem] text-sm leading-relaxed text-slate-100">
              {captionsUnsupported ? (
                <p className="text-xs text-amber-300">
                  Live closed captions are unavailable in this browser (SpeechRecognition API not supported). Use session chat for text communication.
                </p>
              ) : captionError ? (
                <p className="text-xs text-red-300">{captionError}</p>
              ) : captionLines.length === 0 && !interimCaption ? (
                <p className="text-xs text-slate-400">Listening for speech…</p>
              ) : (
                <p>
                  {captionLines.join(' ')}
                  {interimCaption ? <span className="text-slate-300 italic"> {interimCaption}</span> : null}
                </p>
              )}
            </div>
          </div>
        )}

        <div className="absolute bottom-5 left-1/2 z-30 -translate-x-1/2">
          <div className="flex items-center gap-2 rounded-3xl border border-white/10 bg-slate-900/90 px-4 py-3 shadow-2xl backdrop-blur-xl sm:gap-3 sm:px-6">
            <button
              type="button"
              onClick={toggleMic}
              aria-pressed={isMicOn}
              aria-label={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
              className={cn('rounded-2xl p-3 text-lg', isMicOn ? 'bg-slate-700/60 text-white' : 'bg-red-500/20 text-red-400')}
            >
              {isMicOn ? <IoMicOutline aria-hidden="true" /> : <IoMicOffOutline aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={toggleCam}
              aria-pressed={isCamOn}
              aria-label={isCamOn ? 'Turn off camera' : 'Turn on camera'}
              className={cn('rounded-2xl p-3 text-lg', isCamOn ? 'bg-slate-700/60 text-white' : 'bg-red-500/20 text-red-400')}
            >
              {isCamOn ? <IoVideocamOutline aria-hidden="true" /> : <IoVideocamOffOutline aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={() => setCaptionsOn((v) => !v)}
              aria-pressed={captionsOn}
              aria-label="Toggle live closed captions"
              className={cn(
                'flex items-center gap-1 rounded-2xl px-3 py-3 text-xs font-semibold',
                captionsOn ? 'bg-brand-600 text-white' : 'bg-slate-700/60 text-white',
              )}
            >
              <IoTextOutline className="h-4 w-4" aria-hidden="true" />
              <span>CC</span>
            </button>
            {isDoctor && (
              <button
                type="button"
                onClick={() => setShowEhrPanel((v) => !v)}
                aria-expanded={showEhrPanel}
                aria-controls={ehrPanelId}
                aria-label="Toggle clinical EHR and notes panel"
                className={cn(
                  'flex items-center gap-1.5 rounded-2xl px-3 py-3 text-xs font-semibold',
                  showEhrPanel ? 'bg-brand-600 text-white' : 'bg-slate-700/60 text-white',
                )}
              >
                <IoDocumentTextOutline className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">EHR & Notes</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowChat((v) => !v)}
              aria-pressed={showChat}
              aria-controls={chatPanelId}
              aria-label={showChat ? 'Hide session chat' : 'Show session chat'}
              className={cn(
                'rounded-2xl p-3 text-lg',
                showChat ? 'bg-brand-600 text-white' : 'bg-slate-700/60 text-white',
              )}
            >
              <IoChatbubblesOutline aria-hidden="true" />
            </button>
            <div className="mx-1 h-8 w-px bg-slate-700" aria-hidden="true" />
            {isDoctor ? (
              <button
                type="button"
                onClick={() => void endConsultation()}
                className="flex items-center gap-2 rounded-2xl bg-red-600 px-4 py-3 text-sm font-medium text-white hover:bg-red-700"
              >
                <IoCallOutline className="rotate-[135deg]" aria-hidden="true" />
                <span className="hidden sm:inline">End consultation</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void leaveCall()}
                className="flex items-center gap-2 rounded-2xl bg-red-600 px-4 py-3 text-sm font-medium text-white hover:bg-red-700"
              >
                <IoCallOutline className="rotate-[135deg]" aria-hidden="true" />
                <span className="hidden sm:inline">Leave</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {isDoctor && showEhrPanel && (
        <aside
          id={ehrPanelId}
          aria-labelledby={ehrHeadingId}
          className="flex w-full shrink-0 flex-col overflow-hidden rounded-3xl border border-slate-800 bg-slate-900 text-slate-100 lg:w-96"
        >
          <div className="flex items-start justify-between gap-2 border-b border-slate-800 p-4">
            <div>
              <h3 id={ehrHeadingId} className="flex items-center gap-2 font-semibold text-white">
                <IoDocumentTextOutline className="text-brand-400" aria-hidden="true" />
                In-Call Clinical EHR & Notes
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                {encounterContext.data?.patient_name ?? otherLabel}
                {encounterContext.data?.digital_health_id ? ` · ${encounterContext.data.digital_health_id}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowEhrPanel(false)}
              aria-label="Close Clinical EHR and Notes panel"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <IoCloseOutline className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
            <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge tone={canWriteNote ? 'success' : 'neutral'}>
                  {encounterContext.data?.appointment_status?.replace('_', ' ') ?? 'Loading'}
                </Badge>
                {encounterContext.data?.patient_id && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setEhrModalOpen(true)}
                  >
                    Open Full EHR & Rx
                  </Button>
                )}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1.5 text-slate-400">
                <span>Blood: {encounterContext.data?.blood_group ?? '—'}</span>
                <span>DOB: {encounterContext.data?.dob ?? '—'}</span>
              </div>
              {encounterContext.data?.reason && (
                <p className="mt-1.5 text-slate-300">Reason: {encounterContext.data.reason}</p>
              )}
              {((safetyProfile.data?.allergies?.length ?? 0) > 0 || (safetyProfile.data?.chronic_conditions?.length ?? 0) > 0) && (
                <div className="mt-2 flex flex-wrap gap-1.5 border-t border-slate-800 pt-2">
                  {(safetyProfile.data?.allergies ?? []).map((a) => (
                    <Badge key={a} tone="danger">Allergy: {a}</Badge>
                  ))}
                  {(safetyProfile.data?.chronic_conditions ?? []).map((c) => (
                    <Badge key={c} tone="warning">{c}</Badge>
                  ))}
                </div>
              )}
            </div>

            <form
              className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/40 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!canWriteNote) return;
                if (!quickDiagnosis.trim() && !quickNotes.trim() && !quickCarePlan.trim()) return;
                saveQuickNote.mutate();
              }}
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-300">Quick Encounter Note</p>
              {!canWriteNote && (
                <p className="text-xs text-amber-300">
                  Note editing activates once the appointment status is checked in or in progress.
                </p>
              )}
              <div>
                <label htmlFor={quickDiagId} className="mb-1 block text-xs text-slate-300">Working Diagnosis</label>
                <input
                  id={quickDiagId}
                  value={quickDiagnosis}
                  onChange={(e) => setQuickDiagnosis(e.target.value)}
                  disabled={!canWriteNote}
                  placeholder="e.g. Viral upper respiratory infection"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-brand-500 disabled:opacity-50"
                />
              </div>
              <div>
                <label htmlFor={quickNotesId} className="mb-1 block text-xs text-slate-300">Clinical Notes</label>
                <textarea
                  id={quickNotesId}
                  value={quickNotes}
                  onChange={(e) => setQuickNotes(e.target.value)}
                  disabled={!canWriteNote}
                  rows={3}
                  placeholder="History, symptom review, telemedicine exam observations..."
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-brand-500 disabled:opacity-50"
                />
              </div>
              <div>
                <label htmlFor={quickPlanId} className="mb-1 block text-xs text-slate-300">Care Plan</label>
                <textarea
                  id={quickPlanId}
                  value={quickCarePlan}
                  onChange={(e) => setQuickCarePlan(e.target.value)}
                  disabled={!canWriteNote}
                  rows={2}
                  placeholder="Hydration, OTC antipyretics, return precautions..."
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-brand-500 disabled:opacity-50"
                />
              </div>
              <Button
                type="submit"
                size="sm"
                loading={saveQuickNote.isPending}
                disabled={!canWriteNote || (!quickDiagnosis.trim() && !quickNotes.trim() && !quickCarePlan.trim())}
              >
                Save In-Call Note
              </Button>
            </form>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Recent EHR Entries</p>
              <div className="space-y-2">
                {(patientRecords.data ?? []).slice(0, 4).map((r) => (
                  <div key={r.id} className="rounded-xl border border-slate-800 bg-slate-950/40 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-200">{r.title}</span>
                      <span className="text-[10px] text-slate-400">{formatDateTime(r.created_at)}</span>
                    </div>
                    {r.diagnosis && <p className="mt-1 text-slate-300">{r.diagnosis}</p>}
                    {r.notes && <p className="mt-0.5 text-slate-400">{r.notes}</p>}
                  </div>
                ))}
                {(patientRecords.data ?? []).length === 0 && (
                  <p className="text-xs text-slate-500">No prior medical records available.</p>
                )}
              </div>
            </div>
          </div>
        </aside>
      )}

      {showChat && (
        <aside
          id={chatPanelId}
          aria-labelledby={chatHeadingId}
          className="flex w-full shrink-0 flex-col overflow-hidden rounded-3xl border border-slate-800 bg-slate-900 lg:w-96"
        >
          <div className="flex items-start justify-between border-b border-slate-800 p-4">
            <div>
              <h3 id={chatHeadingId} className="flex items-center gap-2 font-semibold text-slate-100">
                <IoChatbubblesOutline className="text-brand-500" aria-hidden="true" />
                Session chat
              </h3>
              <p id={chatTypingId} className="mt-1 text-xs text-slate-400" aria-live="polite">
                {typing ? typing.name + ' is typing...' : 'Visible only to this appointment participants'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowChat(false)}
              aria-label="Close session chat"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
            >
              <IoCloseOutline className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div
            ref={chatScrollRef}
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            aria-label="Consultation chat messages"
            className="flex-1 space-y-4 overflow-y-auto bg-slate-950/50 p-4"
            onMouseEnter={markRead}
            onFocus={markRead}
          >
            {messages.map((m) => (
              <div
                key={m.id}
                className={cn(
                  'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm',
                  m.sender_id === profile?.id
                    ? 'ml-auto rounded-tr-sm bg-brand-600 text-white'
                    : 'rounded-tl-sm bg-slate-800 text-slate-200',
                )}
              >
                <p className="break-words">{m.body}</p>
                <span className="mt-1 block text-right text-[10px] opacity-70">
                  {m.sender_id === profile?.id ? 'You' : otherLabel} · {formatTime(m.created_at)}
                  {m.sender_id === profile?.id && othersRead && othersRead >= m.created_at ? ' · Read' : ''}
                </span>
              </div>
            ))}
            {messages.length === 0 && (
              <div className="flex h-full items-center justify-center text-sm text-slate-500">No messages yet.</div>
            )}
          </div>
          <form
            className="border-t border-slate-800 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              submitChat();
            }}
          >
            <label htmlFor={chatInputId} className="sr-only">
              Type a message in consultation chat
            </label>
            <div className="relative">
              <input
                id={chatInputId}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  signalTyping(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.nativeEvent.isComposing) {
                    e.preventDefault();
                  }
                }}
                autoComplete="off"
                aria-describedby={chatTypingId}
                placeholder="Type a message…"
                className="w-full rounded-full border border-slate-800 bg-slate-950 py-3 pl-4 pr-12 text-sm text-slate-200 focus:border-brand-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!draft.trim()}
                aria-label="Send chat message"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-brand-600 p-2 text-white disabled:bg-slate-800"
              >
                <IoSendOutline aria-hidden="true" />
              </button>
            </div>
          </form>
        </aside>
      )}

      {isDoctor && encounterContext.data?.patient_id && ehrModalOpen && (
        <PatientEhrModal
          open={ehrModalOpen}
          onClose={() => setEhrModalOpen(false)}
          patientId={encounterContext.data.patient_id}
          patientName={encounterContext.data.patient_name || otherLabel}
          appointmentId={context.appointmentId}
        />
      )}
    </div>
  );
}

export default function ConsultationRoom() {
  const { appointmentId } = useParams();
  const [callObject, setCallObject] = useState<DailyCall | null>(null);
  const [context, setContext] = useState<TelemedicineJoinContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    let co: DailyCall | null = null;
    let cancelled = false;

    const init = async () => {
      try {
        if (!appointmentId) throw new Error('A video appointment is required');
        const session = await telemedicineService.join(appointmentId);
        if (cancelled) return;
        setContext(session);
        co = DailyIframe.createCallObject({ url: session.url });
        await co.join({ url: session.url, token: session.token });
        if (cancelled) {
          void co.leave().then(() => co?.destroy());
          return;
        }
        setCallObject(co);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Unable to enter telemedicine session');
      } finally {
        if (!cancelled) setInitializing(false);
      }
    };

    void init();

    return () => {
      cancelled = true;
      if (co) void co.leave().then(() => co?.destroy());
    };
  }, [appointmentId]);

  if (initializing) return <div className="flex min-h-[60vh] items-center justify-center text-slate-400">Preparing your secure telemedicine room…</div>;
  if (error || !context || !callObject) return <div className="mx-auto max-w-2xl p-8 text-center"><p className="text-lg font-semibold text-slate-900 dark:text-white">Unable to join consultation</p><p className="mt-2 text-sm text-slate-500">{error ?? 'The secure room could not be initialized.'}</p></div>;

  return <PageTransition><DailyProvider callObject={callObject}><CallInterface context={context} /></DailyProvider></PageTransition>;
}
