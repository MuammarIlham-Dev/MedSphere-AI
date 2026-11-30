import { useEffect, useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, CalendarDays, Clock, Video, MapPin, ClipboardCheck, Users, FileText } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useDoctorSchedules, useDoctorSlots, useBookAppointment } from '@/hooks/queries/useAppointmentQueries';
import { useMyClinicalReferrals, useMyDependents } from '@/hooks/queries/useEhrQueries';
import { appointmentService } from '@/services/appointment.service';
import { formatDoctorName } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import type { ConsultationType } from '@/types';
import type { SupabaseDoctor } from './DoctorCard';

interface BookingIntakeContext {
  dependentId?: string;
  symptomDuration?: string;
  currentMedications?: string;
  ragSessionId?: string;
  ragTriage?: Record<string, unknown>;
}

interface BookingModalProps {
  doctor: SupabaseDoctor;
  isOpen: boolean;
  onClose: () => void;
  initialReferralId?: string;
  initialTriageSummary?: string;
  initialIntakeContext?: BookingIntakeContext;
}

const weekdayIndex = (dateKey: string) => new Date(`${dateKey}T12:00:00+06:00`).getUTCDay();

const formatDhakaDateKey = (date: Date) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;

  if (!year || !month || !day) throw new Error('Unable to determine date');
  return `${year}-${month}-${day}`;
};

const addDhakaDays = (dateKey: string, days: number) => {
  const d = new Date(`${dateKey}T12:00:00+06:00`);
  d.setUTCDate(d.getUTCDate() + days);
  return formatDhakaDateKey(d);
};

const formatSlotLabel = (slotAt: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(slotAt));

function readQueryParam(name: string): string {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get(name)?.trim() || '';
}

export function BookingModal({
  doctor,
  isOpen,
  onClose,
  initialReferralId,
  initialTriageSummary,
  initialIntakeContext,
}: BookingModalProps) {
  const titleId = useId();
  const reasonId = useId();
  const allergiesCheckId = useId();
  const qc = useQueryClient();

  const urlReferral = readQueryParam('referral');
  const urlTriage = readQueryParam('triage');
  const defaultReferralId = initialReferralId ?? urlReferral;
  const defaultTriage = initialTriageSummary ?? urlTriage;

  const todayKey = useMemo(() => formatDhakaDateKey(new Date()), []);
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [reason, setReason] = useState(() => defaultTriage || '');
  const [consultType, setConsultType] = useState<ConsultationType>(() =>
    doctor.clinic_enabled === false && doctor.video_enabled === true ? 'video' : 'clinic',
  );
  const [dependentId, setDependentId] = useState<string>(initialIntakeContext?.dependentId ?? '');
  const [referralId, setReferralId] = useState<string>(defaultReferralId);
  const [symptomDuration, setSymptomDuration] = useState(initialIntakeContext?.symptomDuration ?? '');
  const [currentMedications, setCurrentMedications] = useState(initialIntakeContext?.currentMedications ?? '');
  const [allergiesConfirmed, setAllergiesConfirmed] = useState(false);

  const { data: dependents } = useMyDependents();
  const { data: referrals } = useMyClinicalReferrals();
  const openReferrals = useMemo(
    () => (referrals ?? []).filter((r) => r.status === 'open'),
    [referrals],
  );

  const {
    data: schedules,
    isLoading: schedulesLoading,
    isError: schedulesError,
    error: schedulesErr,
  } = useDoctorSchedules(doctor.id);
  const {
    data: slots,
    isLoading: slotsLoading,
    isError: slotsError,
    error: slotsErr,
  } = useDoctorSlots(
    doctor.id,
    selectedDateKey,
    consultType,
  );
  const bookAppointment = useBookAppointment();

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, onClose]);

  const upcomingDays = useMemo(
    () => Array.from({ length: 14 }, (_, i) => addDhakaDays(todayKey, i)),
    [todayKey],
  );

  const scheduleForDay = useMemo(() => {
    const weekday = weekdayIndex(selectedDateKey);
    return schedules?.find(
      (s) => s.weekday === weekday && s.type === consultType && s.is_active,
    ) ?? null;
  }, [schedules, selectedDateKey, consultType]);

  const availableSlots = useMemo(
    () => (slots ?? []).filter((slot) => slot.available),
    [slots],
  );

  const handleBook = () => {
    if (!selectedSlot) return;

    bookAppointment.mutate(
      {
        doctor_id: doctor.id,
        hospital_id: doctor.hospital_id || undefined,
        scheduled_at: selectedSlot,
        duration_min: scheduleForDay?.slot_minutes || 15,
        type: consultType,
        reason,
      },
      {
        onSuccess: async (created) => {
          if (created?.id) {
            try {
              await appointmentService.attachContext({
                appointmentId: created.id,
                intakeJson: {
                  symptomDuration: symptomDuration.trim(),
                  currentMedications: currentMedications.trim(),
                  allergiesConfirmed,
                  ...(defaultTriage ? { triageSummary: defaultTriage } : {}),
                  ...(initialIntakeContext?.ragSessionId
                    ? { ragSessionId: initialIntakeContext.ragSessionId }
                    : {}),
                  ...(initialIntakeContext?.ragTriage
                    ? { ragTriage: initialIntakeContext.ragTriage }
                    : {}),
                },
                referralId: referralId.trim() || null,
                dependentId: dependentId || null,
              });
              void qc.invalidateQueries({ queryKey: ['my-clinical-referrals'] });
              void qc.invalidateQueries({ queryKey: ['appointments'] });
            } catch {
              // Appointment is already booked; context attachment failure is non-fatal
            }
          }
          onClose();
        },
      },
    );
  };

  if (!isOpen) return null;

  const isDevBypass =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    localStorage.getItem('dev_bypass') === '1';
  const availabilityError = schedulesError || slotsError;
  const availabilityErrorMessage =
    (slotsErr instanceof Error ? slotsErr.message : '') ||
    (schedulesErr instanceof Error ? schedulesErr.message : '') ||
    'Unable to load available time slots right now.';

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm transition-opacity duration-200"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="relative w-full max-w-2xl bg-white dark:bg-surface-dark rounded-2xl shadow-xl flex flex-col max-h-[90vh] overflow-hidden animate-fade-up"
      >
          <div className="flex items-center justify-between p-5 border-b border-slate-100 dark:border-white/5">
            <div>
              <h2 id={titleId} className="text-xl font-bold text-slate-900 dark:text-white">Book Appointment</h2>
              <p className="text-sm text-slate-500">with {formatDoctorName(doctor.full_name)}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 dark:hover:bg-white/5 transition-colors"
              aria-label="Close booking"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-6">
            {referralId && (
              <div className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50/70 px-4 py-2.5 text-xs dark:border-brand-900/40 dark:bg-brand-950/30">
                <div className="flex items-center gap-2 font-medium text-brand-800 dark:text-brand-200">
                  <FileText className="h-4 w-4" />
                  <span>Linked Specialist Referral</span>
                  <Badge tone="brand">#{referralId.slice(0, 8)}</Badge>
                </div>
                <button
                  type="button"
                  onClick={() => setReferralId('')}
                  className="text-slate-500 hover:text-slate-700 underline"
                >
                  Unlink
                </button>
              </div>
            )}

            <section>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2 mb-3">
                <CalendarDays className="w-4 h-4 text-brand-500" /> Select Date
              </h3>
              <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none">
                {upcomingDays.map((dateKey) => {
                  const date = new Date(`${dateKey}T12:00:00+06:00`);
                  const isSelected = selectedDateKey === dateKey;

                  return (
                    <button
                      type="button"
                      key={dateKey}
                      onClick={() => { setSelectedDateKey(dateKey); setSelectedSlot(null); }}
                      className={`flex flex-col items-center justify-center shrink-0 w-16 h-20 rounded-xl border transition-all ${
                        isSelected
                          ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300 shadow-sm'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 dark:border-white/10 dark:bg-surface-dark-muted dark:text-slate-400'
                      }`}
                    >
                      <span className="text-[10px] font-bold uppercase tracking-wider">
                        {new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', weekday: 'short' }).format(date)}
                      </span>
                      <span className="text-2xl font-bold my-0.5">{new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', day: 'numeric' }).format(date)}</span>
                      <span className="text-[10px] font-medium opacity-80">
                        {new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', month: 'short' }).format(date)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2 mb-3">
                <Clock className="w-4 h-4 text-brand-500" /> Select Time
              </h3>

              {schedulesLoading || slotsLoading ? (
                <div className="flex items-center justify-center p-8 text-slate-500 text-sm">Checking live availability...</div>
              ) : availabilityError ? (
                <div
                  role="alert"
                  className="p-4 rounded-xl border border-rose-200 bg-rose-50/80 text-sm text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200 space-y-1"
                >
                  <p className="font-semibold">Unable to load live appointment slots</p>
                  <p className="text-xs">{availabilityErrorMessage}</p>
                  {isDevBypass && (
                    <p className="text-xs text-amber-800 dark:text-amber-300">
                      Local dev bypass does not issue a Supabase session JWT, so authenticated slot lookup and booking require signing in with a real account.
                    </p>
                  )}
                </div>
              ) : !scheduleForDay ? (
                <div className="p-4 bg-slate-50 dark:bg-white/5 rounded-xl text-center text-sm text-slate-500">
                  Doctor is not available for {consultType === 'video' ? 'video' : 'in-clinic'} consultation on this day.
                </div>
              ) : availableSlots.length === 0 ? (
                <div className="p-4 bg-slate-50 dark:bg-white/5 rounded-xl text-center text-sm text-slate-500">
                  All consultation slots are currently booked for this day.
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {availableSlots.map((slot) => (
                    <button
                      type="button"
                      key={slot.slot_at}
                      onClick={() => setSelectedSlot(slot.slot_at)}
                      className={`py-2 px-1 text-sm font-semibold rounded-lg border transition-all ${
                        selectedSlot === slot.slot_at
                          ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300 shadow-sm'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 dark:border-white/10 dark:bg-surface-dark-muted dark:text-slate-400'
                      }`}
                    >
                      {formatSlotLabel(slot.slot_at)}
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Consultation Type</h3>
              <div className="flex gap-3">
                {(['clinic', 'video'] as const).map((type) => {
                  const enabled = type === 'clinic' ? doctor.clinic_enabled !== false : doctor.video_enabled !== false;
                  return (
                    <button
                      type="button"
                      key={type}
                      disabled={!enabled}
                      onClick={() => { setConsultType(type); setSelectedSlot(null); }}
                      className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-xl border transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                        consultType === type
                          ? 'border-[#1a4a8d] bg-[#1a4a8d]/5 text-[#1a4a8d] dark:border-brand-400 dark:bg-brand-900/20 dark:text-brand-300'
                          : 'border-slate-200 text-slate-600 dark:border-white/10 dark:text-slate-400 hover:border-slate-300'
                      }`}
                    >
                      {type === 'clinic' ? <MapPin className="w-5 h-5" /> : <Video className="w-5 h-5" />}
                      <span className="font-semibold text-sm">{type === 'clinic' ? 'In Clinic' : 'Video Call'}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Patient / Dependent & Referral Selector */}
            <section className="grid gap-4 sm:grid-cols-2">
              <Select
                label="Booking For (Family Dependent)"
                icon={<Users className="w-4 h-4" />}
                value={dependentId}
                onChange={(e) => setDependentId(e.target.value)}
              >
                <option value="">Self (Primary Profile)</option>
                {(dependents ?? []).map((dep) => (
                  <option key={dep.id} value={dep.id}>
                    {dep.full_name} ({dep.relation})
                  </option>
                ))}
              </Select>

              {openReferrals.length > 0 && (
                <Select
                  label="Attach Specialist Referral (Optional)"
                  icon={<FileText className="w-4 h-4" />}
                  value={referralId}
                  onChange={(e) => setReferralId(e.target.value)}
                >
                  <option value="">None</option>
                  {openReferrals.map((ref) => (
                    <option key={ref.id} value={ref.id}>
                      {ref.target_specialty} ({ref.urgency})
                    </option>
                  ))}
                </Select>
              )}
            </section>

            {/* Pre-Visit Intake Checklist */}
            <section className="rounded-xl border border-slate-200 dark:border-white/10 p-4 space-y-3 bg-slate-50/50 dark:bg-white/5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-brand-500" /> Pre-Visit Intake Checklist
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Symptom Duration"
                  value={symptomDuration}
                  onChange={(e) => setSymptomDuration(e.target.value)}
                  placeholder="e.g. 3 days, 2 weeks"
                />
                <Input
                  label="Current Medications"
                  value={currentMedications}
                  onChange={(e) => setCurrentMedications(e.target.value)}
                  placeholder="e.g. Metformin 500mg, None"
                />
              </div>
              <div className="flex items-start gap-2.5 pt-1">
                <input
                  id={allergiesCheckId}
                  type="checkbox"
                  checked={allergiesConfirmed}
                  onChange={(e) => setAllergiesConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                <label htmlFor={allergiesCheckId} className="text-xs text-slate-600 dark:text-slate-300">
                  I confirm that my allergies and chronic conditions are accurately listed for the clinician.
                </label>
              </div>
            </section>

            <section>
              <label htmlFor={reasonId} className="block text-sm font-semibold text-slate-900 dark:text-white mb-2">
                Reason for Visit (Optional)
              </label>
              <textarea
                id={reasonId}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Briefly describe your symptoms or reason for visit..."
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-surface-dark-muted text-sm resize-y h-24 focus:ring-2 focus:ring-brand-500 outline-none transition-all dark:text-white"
              />
            </section>
          </div>

          <div className="p-5 border-t border-slate-100 dark:border-white/5 bg-slate-50 dark:bg-surface-dark-muted flex items-center justify-between">
            <div className="text-sm">
              <span className="text-slate-500">Consultation Fee:</span>
              <span className="ml-2 font-bold text-slate-900 dark:text-white">৳{doctor.consultation_fee ?? 0}</span>
            </div>
            <Button
              type="button"
              onClick={handleBook}
              disabled={!selectedSlot || !scheduleForDay || bookAppointment.isPending}
              className="bg-[#1a4a8d] hover:bg-[#12366b] px-8"
            >
              {bookAppointment.isPending ? 'Booking...' : 'Confirm Booking'}
            </Button>
          </div>
      </div>
    </div>,
    document.body,
  );
}
