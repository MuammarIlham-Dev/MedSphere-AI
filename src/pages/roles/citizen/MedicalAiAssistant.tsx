import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarPlus,
  Check,
  MapPin,
  MessageSquarePlus,
  Mic,
  MicOff,
  Paperclip,
  PhoneCall,
  Send,
  Sparkles,
  Stethoscope,
  Video,
} from 'lucide-react';
import { PageTransition } from '@/components/transitions/PageTransition';
import { Skeleton } from '@/components/ui/KpiCard';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { BookingModal } from '@/components/hospital/BookingModal';
import type { SupabaseDoctor } from '@/components/hospital/DoctorCard';
import { useAuthStore } from '@/stores/authStore';
import { useUpdateProfile } from '@/hooks/queries/useProfileQueries';
import { useMyDependents } from '@/hooks/queries/useEhrQueries';
import {
  useAvailableCities,
  useExtractMedicalReport,
  useMatchedMedsphereDoctors,
  useMedicalRagHealth,
  useMedicalRagSessions,
  useSendMedicalTurn,
  useStartMedicalSession,
} from '@/hooks/queries/useMedicalRagQueries';
import {
  isRagUnavailableError,
  medicalRagService,
  validateWrittenReportFile,
  type ChatTurnRecord,
  type FollowUpPrompt,
  type IntakePatch,
  type MedicalSessionStatus,
  type TriageDecision,
} from '@/services/medicalRag.service';
import { pickPrimaryDirectorySpecialty } from '@/lib/medicalSpecialtyMap';
import { formatDoctorName } from '@/lib/utils';

interface BrowserSpeechResultEvent {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechResultEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function computeAgeYears(dob: string | null | undefined): number | null {
  if (!dob) return null;
  const ts = Date.parse(dob);
  if (Number.isNaN(ts)) return null;
  const years = Math.floor((Date.now() - ts) / (365.25 * 24 * 60 * 60 * 1000));
  return years >= 1 && years <= 120 ? years : null;
}

function mapGenderToSex(gender: string | null | undefined): 'male' | 'female' | null {
  if (gender === 'male' || gender === 'female') return gender;
  return null;
}

function formatHistoryFromDependent(allergies: string[], conditions: string[]): string | undefined {
  const parts: string[] = [];
  if (conditions.length > 0) parts.push(`Conditions: ${conditions.join(', ')}`);
  if (allergies.length > 0) parts.push(`Allergies: ${allergies.join(', ')}`);
  return parts.length > 0 ? parts.join('; ') : undefined;
}

function formatSessionTimestamp(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '';
  return new Date(parsed).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function isNoneOption(label: string): boolean {
  const lower = label.trim().toLowerCase();
  return lower.startsWith('none') || lower.includes('not related') || lower === 'nothing';
}

function renderFormattedParagraphs(text: string) {
  return text
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line, lineIdx) => {
      const segments = line.split(/(\*\*[^*]+\*\*)/g);
      return (
        <p key={lineIdx} className={lineIdx > 0 ? 'mt-2 leading-relaxed' : 'leading-relaxed'}>
          {segments.map((seg, segIdx) => {
            if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
              return (
                <strong key={segIdx} className="font-semibold">
                  {seg.slice(2, -2)}
                </strong>
              );
            }
            return <Fragment key={segIdx}>{seg}</Fragment>;
          })}
        </p>
      );
    });
}

export default function MedicalAiAssistant() {
  const profile = useAuthStore((s) => s.profile);
  const updateProfile = useUpdateProfile();
  const { data: dependents } = useMyDependents();

  const healthQuery = useMedicalRagHealth();
  const citiesQuery = useAvailableCities();
  const sessionsQuery = useMedicalRagSessions();
  const startSession = useStartMedicalSession();
  const sendTurn = useSendMedicalTurn();
  const extractReport = useExtractMedicalReport();

  const fileInputId = useId();
  const messageInputId = useId();
  const dobFieldId = useId();
  const cityFieldId = useId();

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const doctorsSectionRef = useRef<HTMLElement | null>(null);

  const [view, setView] = useState<'home' | 'chat'>('home');
  const [subjectMode, setSubjectMode] = useState<string>('self');
  const [selectedCity, setSelectedCity] = useState<string>(() => profile?.city?.trim() || 'All');
  const [cityTouched, setCityTouched] = useState<boolean>(false);
  const [telehealthOnly, setTelehealthOnly] = useState<boolean>(false);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatTurnRecord[]>([]);
  const [turnStatus, setTurnStatus] = useState<MedicalSessionStatus | null>(null);
  const [triageDecision, setTriageDecision] = useState<TriageDecision | null>(null);
  const [followUpPrompt, setFollowUpPrompt] = useState<FollowUpPrompt | null>(null);
  const [selectedChoices, setSelectedChoices] = useState<string[]>([]);
  const [customChoiceText, setCustomChoiceText] = useState<string>('');
  const [durationSummary, setDurationSummary] = useState<string>('');
  const [historySummary, setHistorySummary] = useState<string>('');

  // Inline demographic fields shown ONLY inside the AI prompt if missing from citizen profile
  const [inlineDob, setInlineDob] = useState<string>(() => profile?.dob ?? '');
  const [inlineAge, setInlineAge] = useState<string>(() => {
    const a = computeAgeYears(profile?.dob);
    return a !== null ? String(a) : '';
  });
  const [inlineSex, setInlineSex] = useState<'male' | 'female' | ''>(() => mapGenderToSex(profile?.gender) ?? '');
  const [inlineCity, setInlineCity] = useState<string>(() => profile?.city?.trim() ?? '');

  const [messageInput, setMessageInput] = useState<string>('');
  const [composerError, setComposerError] = useState<string | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [offlineTriggered, setOfflineTriggered] = useState<boolean>(false);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [bookingDoctor, setBookingDoctor] = useState<SupabaseDoctor | null>(null);

  useEffect(() => {
    if (!cityTouched && profile?.city?.trim()) {
      setSelectedCity(profile.city.trim());
      setInlineCity(profile.city.trim());
    }
  }, [profile?.city, cityTouched]);

  useEffect(() => {
    if (profile?.dob && !inlineDob) {
      setInlineDob(profile.dob);
      const yrs = computeAgeYears(profile.dob);
      if (yrs !== null) setInlineAge(String(yrs));
    }
    if (profile?.gender && !inlineSex) {
      const mapped = mapGenderToSex(profile.gender);
      if (mapped) setInlineSex(mapped);
    }
  }, [profile?.dob, profile?.gender, inlineDob, inlineSex]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (view === 'chat' && turns.length > 0 && typeof threadEndRef.current?.scrollIntoView === 'function') {
      threadEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [view, turns.length, followUpPrompt?.field]);

  const cityOptions = useMemo(() => {
    const fallback = ['Dhaka', 'Rajshahi', 'Chittagong', 'Sylhet', 'Khulna', 'Rangpur', 'Mymensingh'];
    const base = (citiesQuery.data ?? []).length > 0 ? (citiesQuery.data ?? []) : fallback;
    const set = new Set<string>(base);
    if (profile?.city?.trim()) set.add(profile.city.trim());
    if (selectedCity && selectedCity !== 'All') set.add(selectedCity);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [citiesQuery.data, profile?.city, selectedCity]);

  const selectedDependent = useMemo(
    () => (dependents ?? []).find((d) => d.id === subjectMode) ?? null,
    [dependents, subjectMode],
  );

  const showDoctorsSection =
    Boolean(triageDecision && triageDecision.recommended_specialties.length > 0) &&
    (turnStatus === 'TRIAGE_COMPLETE' ||
      turnStatus === 'EVIDENCE_ONLY_LLM_UNAVAILABLE' ||
      turnStatus === 'EMERGENCY_ESCALATION');

  const specialtyNames = useMemo(
    () => (triageDecision?.recommended_specialties ?? []).map((s) => s.specialty),
    [triageDecision],
  );

  const doctorsQuery = useMatchedMedsphereDoctors(
    specialtyNames,
    { city: selectedCity === 'All' ? null : selectedCity, telehealthOnly },
    showDoctorsSection && specialtyNames.length > 0,
  );

  const isRagOffline =
    offlineTriggered ||
    healthQuery.isError ||
    (healthQuery.isSuccess && healthQuery.data?.available === false);

  const buildBaseIntakePatch = (): IntakePatch => {
    const patch: IntakePatch = {};
    if (selectedDependent) {
      const depAge = computeAgeYears(selectedDependent.dob);
      if (depAge !== null) patch.age = depAge;
      const depSex = mapGenderToSex(selectedDependent.gender);
      if (depSex) patch.biological_sex = depSex;
      const hist = formatHistoryFromDependent(
        selectedDependent.allergies,
        selectedDependent.chronic_conditions,
      );
      if (hist) patch.medical_history_and_meds = hist;
      return patch;
    }

    const profAge = computeAgeYears(profile?.dob ?? inlineDob) ?? (inlineAge ? Number(inlineAge) : null);
    if (profAge !== null && Number.isInteger(profAge) && profAge >= 1 && profAge <= 120) {
      patch.age = profAge;
    }
    const profSex = mapGenderToSex(profile?.gender) ?? (inlineSex || null);
    if (profSex === 'male' || profSex === 'female') {
      patch.biological_sex = profSex;
    }
    return patch;
  };

  const resetChatState = () => {
    setActiveSessionId(null);
    setTurns([]);
    setTurnStatus(null);
    setTriageDecision(null);
    setFollowUpPrompt(null);
    setSelectedChoices([]);
    setCustomChoiceText('');
    setDurationSummary('');
    setHistorySummary('');
    setMessageInput('');
    setComposerError(null);
    setOcrError(null);
    setVoiceNote(null);
  };

  const handleStartNewChat = () => {
    resetChatState();
    setView('chat');
  };

  const handleResumeSession = async (sessionId: string) => {
    try {
      const snap = await medicalRagService.getSession(sessionId);
      setActiveSessionId(snap.session_id);
      setTurns(snap.turns);
      setTurnStatus((snap.status as MedicalSessionStatus) || null);
      setTriageDecision(snap.triage ?? null);
      setFollowUpPrompt(snap.follow_up_prompt ?? null);
      setSelectedChoices([]);
      setCustomChoiceText('');
      setDurationSummary(snap.intake_state.duration ?? '');
      setHistorySummary(snap.intake_state.medical_history_and_meds ?? '');
      setComposerError(null);
      setOcrError(null);
      setOfflineTriggered(false);
      setView('chat');
    } catch (err) {
      if (isRagUnavailableError(err)) setOfflineTriggered(true);
    }
  };

  const dispatchChatMessage = async (
    textToSend: string,
    extraPatch?: IntakePatch,
  ) => {
    const trimmed = textToSend.trim();
    if (!trimmed && !extraPatch) return;

    const mergedPatch: IntakePatch = {
      ...buildBaseIntakePatch(),
      ...extraPatch,
    };

    const subjectLabel =
      subjectMode === 'self'
        ? profile?.full_name || 'Self'
        : selectedDependent
          ? `${selectedDependent.full_name} (${selectedDependent.relation})`
          : 'Myself';

    setComposerError(null);
    setSelectedChoices([]);
    setCustomChoiceText('');

    try {
      let sid = activeSessionId;
      if (!sid) {
        const started = await startSession.mutateAsync({
          dependentId: selectedDependent?.id ?? null,
          subjectLabel,
          intakePatch: mergedPatch,
        });
        sid = started.session.session_id;
        setActiveSessionId(sid);
      }

      setTurns((prev) => [
        ...prev,
        { role: 'user', message: trimmed, created_at: new Date().toISOString() },
      ]);

      const resp = await sendTurn.mutateAsync({
        sessionId: sid,
        message: trimmed,
        intakePatch: mergedPatch,
        telehealthOnly,
      });

      setTurns((prev) => [
        ...prev,
        { role: 'assistant', message: resp.assistant_message, created_at: new Date().toISOString() },
      ]);
      setTurnStatus(resp.status);
      setTriageDecision(resp.triage);
      setFollowUpPrompt(resp.follow_up_prompt ?? null);
      if (resp.intake_state.duration) setDurationSummary(resp.intake_state.duration);
      if (resp.intake_state.medical_history_and_meds) {
        setHistorySummary(resp.intake_state.medical_history_and_meds);
      }
      setOfflineTriggered(false);
    } catch (err) {
      if (isRagUnavailableError(err)) {
        setOfflineTriggered(true);
      } else {
        setComposerError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      }
    }
  };

  const handleComposerSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const msg = messageInput.trim();
    if (!msg) {
      setComposerError('Please describe how you feel or answer above.');
      document.getElementById(messageInputId)?.focus();
      return;
    }
    setMessageInput('');
    await dispatchChatMessage(msg);
  };

  const handleSingleChoiceClick = async (option: string) => {
    if (busy) return;
    await dispatchChatMessage(option);
  };

  const handleToggleMultiChoice = async (option: string) => {
    if (busy) return;
    if (isNoneOption(option)) {
      await dispatchChatMessage(option);
      return;
    }
    setSelectedChoices((prev) =>
      prev.includes(option) ? prev.filter((item) => item !== option) : [...prev, option],
    );
  };

  const handleMultiChoiceContinue = async () => {
    if (busy) return;
    const parts = [...selectedChoices];
    if (customChoiceText.trim()) parts.push(customChoiceText.trim());
    if (parts.length === 0) return;
    await dispatchChatMessage(parts.join(', '));
  };

  const handleInlineBasicsSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;

    const computedFromDob = computeAgeYears(inlineDob);
    const parsedAge = computedFromDob ?? (inlineAge ? Number(inlineAge) : null);
    if (parsedAge === null || !Number.isInteger(parsedAge) || parsedAge < 1 || parsedAge > 120) {
      setComposerError('Please enter your date of birth or valid age.');
      return;
    }
    if (inlineSex !== 'male' && inlineSex !== 'female') {
      setComposerError('Please select your biological sex.');
      return;
    }
    const chosenCity = inlineCity.trim();
    if (chosenCity && chosenCity !== 'All') {
      setCityTouched(true);
      setSelectedCity(chosenCity);
    }

    if (subjectMode === 'self') {
      const profileUpdate: Partial<{ dob: string; gender: 'male' | 'female'; city: string }> = {};
      if (inlineDob && !profile?.dob) profileUpdate.dob = inlineDob;
      if (!profile?.gender) profileUpdate.gender = inlineSex;
      if (chosenCity && chosenCity !== 'All' && !profile?.city) profileUpdate.city = chosenCity;
      if (Object.keys(profileUpdate).length > 0) {
        updateProfile.mutate(profileUpdate);
      }
    }

    const summary = `Age ${parsedAge}, ${inlineSex}`;
    await dispatchChatMessage(summary, {
      age: parsedAge,
      biological_sex: inlineSex,
    });
  };

  const handleReportUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setOcrError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const err = validateWrittenReportFile(file);
    if (err) {
      setOcrError(err);
      e.target.value = '';
      return;
    }

    try {
      let sid = activeSessionId;
      if (!sid) {
        const started = await startSession.mutateAsync({
          dependentId: selectedDependent?.id ?? null,
          subjectLabel: selectedDependent?.full_name ?? profile?.full_name ?? 'Self',
          intakePatch: buildBaseIntakePatch(),
        });
        sid = started.session.session_id;
        setActiveSessionId(sid);
      }
      const res = await extractReport.mutateAsync({ file, sessionId: sid });
      setTurns((prev) => [
        ...prev,
        {
          role: 'system',
          message: `Attached "${res.report.filename}"`,
          created_at: new Date().toISOString(),
        },
      ]);
    } catch (uploadErr) {
      if (isRagUnavailableError(uploadErr)) {
        setOfflineTriggered(true);
      } else {
        setOcrError(uploadErr instanceof Error ? uploadErr.message : 'Unable to attach file.');
      }
    } finally {
      e.target.value = '';
    }
  };

  const handleToggleVoice = () => {
    setVoiceNote(null);
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceNote('Voice typing is not supported in this browser. Please type your symptoms below.');
      return;
    }

    const recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim() ?? '';
      if (transcript) {
        setMessageInput((prev) => (prev ? `${prev.trim()} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => {
      setIsListening(false);
      setVoiceNote('Could not capture audio. Check microphone permissions or type instead.');
    };
    recognition.onend = () => {
      setIsListening(false);
    };

    recognitionRef.current = recognition;
    setIsListening(true);
    recognition.start();
  };

  const busy = startSession.isPending || sendTurn.isPending;
  const directorySpecialty = pickPrimaryDirectorySpecialty(triageDecision?.recommended_specialties ?? []);
  const firstUserMessage = turns.find((t) => t.role === 'user')?.message ?? '';
  const triageHandoverSummary = [
    directorySpecialty ? `Suggested: ${directorySpecialty}` : '',
    durationSummary ? `Duration: ${durationSummary}` : '',
    firstUserMessage,
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 450);

  const needsCityInInlineBasics = !profile?.city?.trim() && (!selectedCity || selectedCity === 'All');
  const lastAssistantIdx = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i]?.role === 'assistant') return i;
    }
    return -1;
  }, [turns]);

  return (
    <PageTransition>
      <div className="citizen-chat-shell mx-auto w-full max-w-3xl pb-12">
        {isRagOffline && (
          <div
            role="alert"
            className="mb-6 rounded-2xl border border-rose-200 bg-rose-50/90 p-5 text-rose-950 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                  AI Health Assistant Unavailable
                </h2>
                <p className="text-xs leading-relaxed text-rose-900/90 dark:text-rose-200">
                  Our health assistant is offline right now. If this is an emergency, call 999 or open Emergency SOS.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <a
                  href="tel:999"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                  Call 999
                </a>
                <Link
                  to="/app/emergency"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:bg-rose-900/40 dark:text-rose-100"
                >
                  Emergency SOS
                </Link>
                <Link
                  to="/app/directory"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-white/15 dark:bg-slate-900 dark:text-slate-100"
                >
                  Find a Doctor
                </Link>
              </div>
            </div>
          </div>
        )}

        {view === 'home' ? (
          <div className="space-y-8 pt-6">
            <div className="rounded-3xl border border-slate-200/80 bg-white/90 px-6 py-12 text-center shadow-sm dark:border-white/10 dark:bg-slate-900/80">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-50 text-cyan-600 dark:bg-cyan-950/60 dark:text-cyan-400">
                <Sparkles className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                AI Health Assistant
              </h1>
              <p className="mx-auto mt-2 max-w-md text-sm text-slate-600 dark:text-slate-300">
                Describe what you are feeling by typing or voice, answer a few quick taps, and see matching doctors nearby.
              </p>

              {(dependents ?? []).length > 0 && (
                <div className="mt-5 flex justify-center">
                  <label className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200">
                    <span>Talking for</span>
                    <select
                      aria-label="Talking for"
                      value={subjectMode}
                      onChange={(e) => setSubjectMode(e.target.value)}
                      className="bg-transparent font-semibold text-slate-900 focus:outline-none dark:text-white"
                    >
                      <option value="self">Myself ({profile?.full_name ?? 'Profile'})</option>
                      {(dependents ?? []).map((dep) => (
                        <option key={dep.id} value={dep.id}>
                          {dep.full_name} ({dep.relation})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              <div className="mt-7 flex justify-center">
                <Button
                  type="button"
                  size="lg"
                  disabled={isRagOffline}
                  onClick={handleStartNewChat}
                  className="px-7 py-3 text-base shadow-sm"
                >
                  <MessageSquarePlus className="h-5 w-5" aria-hidden="true" />
                  Start New Chat
                </Button>
              </div>
            </div>

            <section aria-label="Previous Chats" className="space-y-3">
              <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                Previous Chats
              </h2>
              {sessionsQuery.isLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-16 w-full rounded-2xl" />
                  <Skeleton className="h-16 w-full rounded-2xl" />
                </div>
              ) : (sessionsQuery.data ?? []).length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 px-5 py-6 text-center text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">
                  Your past health conversations will appear here.
                </div>
              ) : (
                <ul className="space-y-2">
                  {(sessionsQuery.data ?? []).map((sess) => (
                    <li key={sess.id}>
                      <button
                        type="button"
                        onClick={() => void handleResumeSession(sess.aegis_session_id)}
                        className="w-full rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 text-left transition hover:border-cyan-400 hover:bg-cyan-50/30 dark:border-white/10 dark:bg-slate-900/70 dark:hover:border-cyan-500/60"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                            {sess.chief_complaint || 'Health Conversation'}
                          </span>
                          <span className="shrink-0 text-xs text-slate-500">
                            {formatSessionTimestamp(sess.updated_at)}
                          </span>
                        </div>
                        {(sess.recommended_specialties ?? []).length > 0 && (
                          <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
                            {sess.recommended_specialties[0]}
                          </p>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <p className="text-center text-[11px] text-slate-500 dark:text-slate-400">
              AI Health Assistant is for assisting and general health guidance only — it is not a certified doctor and does not replace professional medical advice.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Compact Single-Row Chat Top Bar */}
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3 dark:border-white/10">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setView('home')}
                  aria-label="Back to Previous Chats"
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-slate-900 dark:text-slate-200"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Chats
                </button>
                <h1 className="text-base font-semibold text-slate-900 dark:text-white">
                  AI Health Assistant
                </h1>
              </div>

              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-white/10 dark:bg-slate-900 dark:text-slate-200">
                  <MapPin className="h-3.5 w-3.5 text-cyan-600 shrink-0" aria-hidden="true" />
                  <select
                    aria-label="Your city"
                    value={selectedCity}
                    onChange={(e) => {
                      setCityTouched(true);
                      setSelectedCity(e.target.value);
                    }}
                    className="bg-transparent font-medium focus:outline-none"
                  >
                    <option value="All">All Cities</option>
                    {cityOptions.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <Button type="button" variant="secondary" size="sm" onClick={handleStartNewChat}>
                  New Chat
                </Button>
              </div>
            </header>

            {/* Emergency Guidance inside chat when red flags trigger */}
            {triageDecision?.emergency_triggered && (
              <div
                role="alert"
                className="rounded-2xl border-2 border-rose-500 bg-rose-50 p-4 text-rose-950 dark:bg-rose-950/50 dark:text-rose-100"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Immediate Emergency Attention Recommended
                    </p>
                    <p className="text-xs leading-relaxed">
                      Please seek emergency medical care right away or call Bangladesh National Emergency Service (999).
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <a
                      href="tel:999"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700"
                    >
                      <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                      Call 999 Now
                    </a>
                    <Link
                      to="/app/emergency"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400 bg-white px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:bg-rose-900/60 dark:text-rose-100"
                    >
                      Open Emergency SOS
                    </Link>
                  </div>
                </div>
              </div>
            )}

            {/* Full-Length Chat Thread */}
            <div
              className="min-h-[48vh] space-y-4 rounded-3xl border border-slate-200/80 bg-white/85 p-4 sm:p-6 dark:border-white/10 dark:bg-slate-900/70"
              aria-live="polite"
            >
              {turns.length === 0 ? (
                <div className="flex min-h-[38vh] flex-col items-center justify-center text-center px-4">
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                    How can I help you today?
                  </p>
                  <p className="mt-1.5 max-w-md text-xs text-slate-500 dark:text-slate-400">
                    Tell me what symptoms you are noticing, or tap the microphone to speak.
                  </p>
                </div>
              ) : (
                turns.map((turn, idx) => {
                  const isUser = turn.role === 'user';
                  const isSystem = turn.role === 'system';
                  const showInlinePrompt =
                    !isUser &&
                    !isSystem &&
                    idx === lastAssistantIdx &&
                    Boolean(followUpPrompt) &&
                    !triageDecision?.emergency_triggered;

                  return (
                    <div
                      key={`${turn.created_at}-${idx}`}
                      className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[90%] sm:max-w-[82%] rounded-2xl px-4 py-3 text-sm ${
                          isUser
                            ? 'bg-cyan-600 text-white'
                            : isSystem
                              ? 'bg-slate-100 text-slate-600 text-xs dark:bg-white/10 dark:text-slate-300'
                              : 'bg-slate-100/90 text-slate-800 dark:bg-white/5 dark:text-slate-100'
                        }`}
                      >
                        <div>{renderFormattedParagraphs(turn.message)}</div>

                        {showDoctorsSection && !isUser && !isSystem && idx === lastAssistantIdx && (
                          <button
                            type="button"
                            onClick={() =>
                              doctorsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                            }
                            className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-cyan-600/10 px-3 py-1 text-xs font-semibold text-cyan-700 hover:bg-cyan-600/20 dark:bg-cyan-400/10 dark:text-cyan-300"
                          >
                            View recommended doctors below ↓
                          </button>
                        )}

                        {showInlinePrompt && followUpPrompt && (
                          <div className="mt-3 border-t border-slate-200/80 pt-3 dark:border-white/10">
                            {followUpPrompt.field === 'age_sex' ? (
                              <form onSubmit={handleInlineBasicsSubmit} className="space-y-3">
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                  <div>
                                    <label
                                      htmlFor={dobFieldId}
                                      className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1"
                                    >
                                      Date of Birth (or Age)
                                    </label>
                                    <input
                                      id={dobFieldId}
                                      type="date"
                                      max={new Date().toISOString().slice(0, 10)}
                                      value={inlineDob}
                                      onChange={(e) => {
                                        setInlineDob(e.target.value);
                                        const yrs = computeAgeYears(e.target.value);
                                        if (yrs !== null) setInlineAge(String(yrs));
                                      }}
                                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-white/15 dark:bg-slate-900 dark:text-white"
                                    />
                                    <input
                                      type="number"
                                      min={1}
                                      max={120}
                                      aria-label="Age in years"
                                      placeholder="Or age (years)"
                                      value={inlineAge}
                                      onChange={(e) => setInlineAge(e.target.value)}
                                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-white/15 dark:bg-slate-900 dark:text-white"
                                    />
                                  </div>

                                  <div>
                                    <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                                      Biological Sex
                                    </span>
                                    <div className="flex gap-2">
                                      {(['female', 'male'] as const).map((sexVal) => (
                                        <button
                                          key={sexVal}
                                          type="button"
                                          aria-pressed={inlineSex === sexVal}
                                          onClick={() => setInlineSex(sexVal)}
                                          className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold capitalize transition ${
                                            inlineSex === sexVal
                                              ? 'border-cyan-600 bg-cyan-600 text-white'
                                              : 'border-slate-300 bg-white text-slate-700 hover:border-cyan-500 dark:border-white/15 dark:bg-slate-900 dark:text-slate-200'
                                          }`}
                                        >
                                          {sexVal}
                                        </button>
                                      ))}
                                    </div>

                                    {needsCityInInlineBasics && (
                                      <div className="mt-2">
                                        <label
                                          htmlFor={cityFieldId}
                                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1"
                                        >
                                          City
                                        </label>
                                        <select
                                          id={cityFieldId}
                                          value={inlineCity}
                                          onChange={(e) => setInlineCity(e.target.value)}
                                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-white/15 dark:bg-slate-900 dark:text-white"
                                        >
                                          <option value="">Select city…</option>
                                          {cityOptions.map((c) => (
                                            <option key={c} value={c}>
                                              {c}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                <div className="flex justify-end">
                                  <Button type="submit" size="sm" disabled={busy}>
                                    Save &amp; Continue
                                  </Button>
                                </div>
                              </form>
                            ) : followUpPrompt.multi_select ? (
                              <div className="space-y-2.5">
                                <div className="flex flex-wrap gap-2">
                                  {followUpPrompt.options.map((opt) => {
                                    const active = selectedChoices.includes(opt);
                                    const isNone = isNoneOption(opt);
                                    return (
                                      <button
                                        key={opt}
                                        type="button"
                                        disabled={busy}
                                        aria-pressed={active}
                                        onClick={() => void handleToggleMultiChoice(opt)}
                                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                                          active
                                            ? 'border-cyan-600 bg-cyan-600 text-white'
                                            : isNone
                                              ? 'border-slate-300 bg-white/80 text-slate-600 hover:border-slate-400 dark:border-white/15 dark:bg-slate-900 dark:text-slate-300'
                                              : 'border-slate-300 bg-white text-slate-800 hover:border-cyan-500 dark:border-white/15 dark:bg-slate-900 dark:text-slate-100'
                                        }`}
                                      >
                                        {active && <Check className="h-3 w-3" aria-hidden="true" />}
                                        {opt}
                                      </button>
                                    );
                                  })}
                                </div>

                                {(selectedChoices.length > 0 || followUpPrompt.allow_custom) && (
                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    {followUpPrompt.allow_custom && (
                                      <input
                                        type="text"
                                        value={customChoiceText}
                                        onChange={(e) => setCustomChoiceText(e.target.value)}
                                        placeholder="Or add something else…"
                                        disabled={busy}
                                        className="flex-1 min-w-[160px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-white/15 dark:bg-slate-900 dark:text-white"
                                      />
                                    )}
                                    {(selectedChoices.length > 0 || customChoiceText.trim().length > 0) && (
                                      <Button
                                        type="button"
                                        size="sm"
                                        disabled={busy}
                                        onClick={() => void handleMultiChoiceContinue()}
                                      >
                                        Continue
                                      </Button>
                                    )}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                {followUpPrompt.options.map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleSingleChoiceClick(opt)}
                                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition hover:border-cyan-500 hover:bg-cyan-50 dark:border-white/15 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-cyan-500"
                                  >
                                    {opt}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {busy && (
                <div className="flex justify-start">
                  <div className="rounded-2xl bg-slate-100 px-4 py-2.5 text-xs text-slate-500 dark:bg-white/5 dark:text-slate-400">
                    Thinking…
                  </div>
                </div>
              )}
              <div ref={threadEndRef} />
            </div>

            {/* Bottom Chat Composer Bar */}
            <div className="space-y-2">
              {composerError && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {composerError}
                </p>
              )}
              {ocrError && (
                <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {ocrError}
                </p>
              )}
              {voiceNote && (
                <p className="text-xs text-slate-500 dark:text-slate-400">{voiceNote}</p>
              )}

              <form
                onSubmit={handleComposerSubmit}
                noValidate
                className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm dark:border-white/10 dark:bg-slate-900"
              >
                <input
                  id={fileInputId}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.bmp,.tiff,.tif"
                  onChange={(e) => void handleReportUpload(e)}
                  disabled={extractReport.isPending || isRagOffline}
                  className="sr-only"
                />
                <label
                  htmlFor={fileInputId}
                  aria-label="Attach medical report"
                  className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
                  title="Attach lab or clinic report"
                >
                  <Paperclip className="h-4 w-4" aria-hidden="true" />
                </label>

                <button
                  type="button"
                  onClick={handleToggleVoice}
                  aria-label={isListening ? 'Stop voice input' : 'Voice input'}
                  aria-pressed={isListening}
                  disabled={busy || isRagOffline}
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${
                    isListening
                      ? 'bg-rose-500 text-white'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white'
                  }`}
                  title={isListening ? 'Listening… click to stop' : 'Speak your symptoms'}
                >
                  {isListening ? (
                    <MicOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>

                <input
                  id={messageInputId}
                  type="text"
                  value={messageInput}
                  onChange={(e) => {
                    setMessageInput(e.target.value);
                    if (composerError) setComposerError(null);
                  }}
                  placeholder={isListening ? 'Listening…' : 'Describe your symptoms or ask a follow-up…'}
                  disabled={busy || isRagOffline}
                  className="flex-1 bg-transparent px-2 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white"
                />

                <Button
                  type="submit"
                  size="sm"
                  disabled={busy || isRagOffline}
                  loading={busy}
                  aria-label="Send"
                  className="shrink-0 rounded-xl"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Send</span>
                </Button>
              </form>

              <p className="text-center text-[11px] text-slate-500 dark:text-slate-400">
                AI Health Assistant is for assisting and general health guidance only — it is not a certified doctor and is not responsible for medical decisions.
              </p>
            </div>

            {/* Suggested Doctors Rendered BELOW Chat & Composer Once Assessment Completes */}
            {showDoctorsSection && triageDecision && (
              <section
                ref={doctorsSectionRef}
                aria-label="Recommended Doctors"
                className="space-y-4 border-t border-slate-200/80 pt-6 dark:border-white/10"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                      <Stethoscope className="h-4 w-4 text-cyan-600" aria-hidden="true" />
                      Recommended Doctors
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>Suggested specialty: {directorySpecialty}</span>
                      {doctorsQuery.data?.citySearched && (
                        doctorsQuery.data.matchedInCity ? (
                          <Badge tone="success">Exact match in {doctorsQuery.data.citySearched}</Badge>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-300">
                            Showing top specialists across Bangladesh
                          </span>
                        )
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={telehealthOnly}
                        onChange={(e) => setTelehealthOnly(e.target.checked)}
                        className="rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
                      />
                      <Video className="h-3.5 w-3.5 text-cyan-600" aria-hidden="true" />
                      Video only
                    </label>
                    <Link
                      to={`/app/directory?specialty=${encodeURIComponent(directorySpecialty)}&triage=${encodeURIComponent(triageHandoverSummary)}${selectedCity !== 'All' ? `&city=${encodeURIComponent(selectedCity)}` : ''}`}
                      className="text-xs font-semibold text-cyan-700 hover:underline dark:text-cyan-400"
                    >
                      Browse All →
                    </Link>
                  </div>
                </div>

                {doctorsQuery.isLoading ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Skeleton className="h-28 w-full rounded-2xl" />
                    <Skeleton className="h-28 w-full rounded-2xl" />
                  </div>
                ) : (doctorsQuery.data?.doctors ?? []).length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
                    No doctors matched that filter.{' '}
                    <Link
                      to={`/app/directory?triage=${encodeURIComponent(triageHandoverSummary)}${selectedCity !== 'All' ? `&city=${encodeURIComponent(selectedCity)}` : ''}`}
                      className="font-semibold text-cyan-700 underline"
                    >
                      Open full directory
                    </Link>
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {(doctorsQuery.data?.doctors ?? []).map((doc) => (
                      <div
                        key={doc.id}
                        className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-slate-900"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-bold text-slate-900 dark:text-white">
                                {formatDoctorName(doc.full_name)}
                              </p>
                              <p className="text-xs font-medium text-cyan-700 dark:text-cyan-400">
                                {doc.specialty}
                              </p>
                            </div>
                            <Badge tone="brand">৳{doc.consultation_fee ?? 0}</Badge>
                          </div>
                          <p className="mt-1.5 text-xs text-slate-500">
                            {doc.hospital_name ?? 'MedSphere Partner Clinic'}
                            {doc.city ? ` · ${doc.city}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center justify-between border-t border-slate-100 pt-2 dark:border-white/10">
                          <span className="text-[11px] text-slate-500">
                            ★ {Number(doc.rating_avg ?? 0).toFixed(1)} · {doc.video_enabled ? 'Clinic & Video' : 'In-Clinic'}
                          </span>
                          <Button size="sm" onClick={() => setBookingDoctor(doc)}>
                            <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            Book Appointment
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>

      {bookingDoctor && (
        <BookingModal
          doctor={bookingDoctor}
          isOpen={Boolean(bookingDoctor)}
          onClose={() => setBookingDoctor(null)}
          initialTriageSummary={triageHandoverSummary}
          initialIntakeContext={{
            dependentId: selectedDependent?.id,
            symptomDuration: durationSummary,
            currentMedications: historySummary,
            ragSessionId: activeSessionId ?? undefined,
            ragTriage: triageDecision
              ? {
                  urgency: triageDecision.urgency,
                  emergency_triggered: triageDecision.emergency_triggered,
                  recommended_specialties: triageDecision.recommended_specialties,
                }
              : undefined,
          }}
        />
      )}
    </PageTransition>
  );
}
