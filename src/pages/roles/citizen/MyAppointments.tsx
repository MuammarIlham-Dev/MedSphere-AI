import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  useMyAppointments,
  useRescheduleAppointment,
  useUpdateAppointmentStatus,
  useDoctorSlots,
  useAppointmentFeedback,
  useSubmitAppointmentFeedback,
} from '@/hooks/queries/useAppointmentQueries';
import { Card } from '@/components/ui/Card';
import { PageHeader, Skeleton, EmptyState } from '@/components/ui/KpiCard';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { PageTransition } from '@/components/transitions/PageTransition';
import { Badge } from '@/components/ui/Badge';
import { formatDoctorName, formatTime } from '@/lib/utils';
import {
  CalendarDays,
  Clock,
  MapPin,
  Video,
  Stethoscope,
  Hash,
  XCircle,
  CheckCircle2,
  RotateCcw,
  Star,
  MessageSquare,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { Appointment } from '@/types';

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

const slotLabel = (slotAt: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(slotAt));

export default function MyAppointments() {
  const { data: appointments, isLoading, isError, error, refetch } = useMyAppointments();
  const [activeTab, setActiveTab] = useState<'upcoming' | 'past'>('upcoming');
  const [rescheduleAppointment, setRescheduleAppointment] = useState<Appointment | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [ratingTarget, setRatingTarget] = useState<Appointment | null>(null);
  const [ratingStars, setRatingStars] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const navigate = useNavigate();

  const updateStatus = useUpdateAppointmentStatus();
  const completedIds = useMemo(
    () => (appointments ?? []).filter((a) => a.status === 'completed').map((a) => a.id),
    [appointments],
  );
  const feedbackQuery = useAppointmentFeedback(completedIds);
  const submitFeedback = useSubmitAppointmentFeedback();
  const feedbackMap = useMemo(
    () => new Map((feedbackQuery.data ?? []).map((f) => [f.appointment_id, f])),
    [feedbackQuery.data],
  );

  const { upcoming, past } = useMemo(() => {
    const all = appointments || [];
    const now = new Date();

    return {
      upcoming: all.filter((a) => {
        if (a.status === 'cancelled' || a.status === 'completed' || a.status === 'no_show') return false;
        return new Date(a.scheduled_at) >= now;
      }),
      past: all.filter((a) => {
        if (a.status === 'cancelled' || a.status === 'completed' || a.status === 'no_show') return true;
        return new Date(a.scheduled_at) < now;
      }),
    };
  }, [appointments]);

  const handleCancel = (id: string) => {
    setCancellingId(id);
  };

  return (
    <>
      <PageTransition>
        <div className="mx-auto max-w-5xl">
          <PageHeader
            title="My Appointments"
            subtitle="Manage upcoming consultations, reschedule when needed, and review completed visits"
          />

          <div className="mb-6 flex gap-2 border-b border-slate-200 dark:border-white/10 pb-px">
            <button
              onClick={() => setActiveTab('upcoming')}
              className={`px-4 py-2 text-sm font-semibold transition-colors border-b-2 ${
                activeTab === 'upcoming'
                  ? 'border-[#1a4a8d] text-[#1a4a8d] dark:border-brand-400 dark:text-brand-400'
                  : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
              }`}
            >
              Upcoming ({upcoming.length})
            </button>
            <button
              onClick={() => setActiveTab('past')}
              className={`px-4 py-2 text-sm font-semibold transition-colors border-b-2 ${
                activeTab === 'past'
                  ? 'border-[#1a4a8d] text-[#1a4a8d] dark:border-brand-400 dark:text-brand-400'
                  : 'border-transparent text-slate-500 hover:text-slate-300'
              }`}
            >
              Past & Cancelled ({past.length})
            </button>
          </div>

          {isLoading ? (
            <div className="grid gap-4">
              {[1, 2, 3].map((i) => <Skeleton key={i} className="h-40 w-full rounded-2xl" />)}
            </div>
          ) : isError ? (
            <EmptyState
              title="Unable to load appointments"
              hint={
                import.meta.env.DEV && typeof window !== 'undefined' && localStorage.getItem('dev_bypass') === '1'
                  ? 'Local dev bypass does not carry a real Supabase session JWT. Sign in with a real account to load live appointments.'
                  : (error instanceof Error ? error.message : 'Please check your connection and try again.')
              }
              action={
                <Button size="sm" variant="secondary" onClick={() => void refetch()}>
                  Try again
                </Button>
              }
            />
          ) : displayListPlaceholder(activeTab, upcoming, past).length === 0 ? (
            <EmptyState
              title={activeTab === 'upcoming' ? 'No upcoming appointments' : 'No past appointments'}
              hint={activeTab === 'upcoming' ? 'Book a new consultation from the doctor directory.' : "You haven't had any appointments yet."}
              action={
                activeTab === 'upcoming' ? (
                  <Button size="sm" onClick={() => navigate('/app/directory')}>
                    Browse Doctor Directory
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid gap-4">
              {displayListPlaceholder(activeTab, upcoming, past).map((apt) => (
                <AppointmentCard
                  key={apt.id}
                  appointment={apt}
                  isPast={activeTab === 'past'}
                  feedback={feedbackMap.get(apt.id)}
                  onCancel={() => handleCancel(apt.id)}
                  onReschedule={() => setRescheduleAppointment(apt)}
                  onJoin={() => navigate(`/app/consult/${apt.id}`)}
                  onMessage={() => navigate(`/app/messages?appointment=${apt.id}`)}
                  onRate={() => {
                    const existing = feedbackMap.get(apt.id);
                    setRatingStars(existing?.rating ?? 5);
                    setRatingComment(existing?.comment ?? '');
                    setRatingTarget(apt);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </PageTransition>

      {rescheduleAppointment && (
        <RescheduleDialog
          appointment={rescheduleAppointment}
          onClose={() => setRescheduleAppointment(null)}
        />
      )}

      <Modal
        open={!!cancellingId}
        onClose={() => setCancellingId(null)}
        title="Cancel appointment?"
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Are you sure you want to cancel this consultation? The time slot will be released for other patients.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setCancellingId(null)}>
            Keep appointment
          </Button>
          <Button
            variant="danger"
            loading={updateStatus.isPending}
            onClick={() => {
              if (!cancellingId) return;
              updateStatus.mutate(
                { id: cancellingId, status: 'cancelled', reason: 'Cancelled by patient' },
                { onSuccess: () => setCancellingId(null) },
              );
            }}
          >
            Confirm cancellation
          </Button>
        </div>
      </Modal>

      <Modal
        open={!!ratingTarget}
        onClose={() => setRatingTarget(null)}
        title={ratingTarget ? `Rate ${formatDoctorName(ratingTarget.doctor_name ?? 'your doctor')}` : 'Rate consultation'}
      >
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">Consultation rating</p>
            <div className="flex gap-2">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={`Rate ${value} stars`}
                  onClick={() => setRatingStars(value)}
                  className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-colors ${
                    value <= ratingStars
                      ? 'border-amber-400 bg-amber-50 text-amber-500 dark:border-amber-600 dark:bg-amber-950/40'
                      : 'border-slate-200 text-slate-400 dark:border-white/10'
                  }`}
                >
                  <Star className={`h-5 w-5 ${value <= ratingStars ? 'fill-amber-400' : ''}`} />
                </button>
              ))}
            </div>
          </div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            Comments (optional)
            <textarea
              rows={3}
              value={ratingComment}
              onChange={(e) => setRatingComment(e.target.value)}
              placeholder="Share how your visit went…"
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRatingTarget(null)}>Cancel</Button>
            <Button
              loading={submitFeedback.isPending}
              onClick={() => {
                if (!ratingTarget) return;
                submitFeedback.mutate(
                  { appointmentId: ratingTarget.id, rating: ratingStars, comment: ratingComment },
                  { onSuccess: () => setRatingTarget(null) },
                );
              }}
            >
              Submit rating
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

function displayListPlaceholder(
  activeTab: 'upcoming' | 'past',
  upcoming: Appointment[],
  past: Appointment[]
) {
  return activeTab === 'upcoming' ? upcoming : past;
}

function AppointmentCard({
  appointment: a,
  isPast,
  feedback,
  onCancel,
  onReschedule,
  onJoin,
  onMessage,
  onRate,
}: {
  appointment: Appointment;
  isPast: boolean;
  feedback?: { rating: number; comment: string | null };
  onCancel: () => void;
  onReschedule: () => void;
  onJoin: () => void;
  onMessage: () => void;
  onRate: () => void;
}) {
  const date = new Date(a.scheduled_at);
  const isToday = date.toLocaleDateString('en-US', { timeZone: 'Asia/Dhaka' }) ===
    new Date().toLocaleDateString('en-US', { timeZone: 'Asia/Dhaka' });
  const canManage = !isPast && (a.status === 'booked' || a.status === 'confirmed');
  const joinStart = date.getTime() - 15 * 60_000;
  const joinEnd = date.getTime() + a.duration_min * 60_000 + 60 * 60_000;
  const canJoin = !isPast && a.type === 'video' && ['confirmed', 'checked_in', 'in_progress'].includes(a.status) && Date.now() >= joinStart && Date.now() <= joinEnd;

  const getStatusBadge = () => {
    switch (a.status) {
      case 'cancelled':
        return <Badge tone="danger"><XCircle className="w-3 h-3 mr-1" /> Cancelled</Badge>;
      case 'completed':
        return <Badge tone="success"><CheckCircle2 className="w-3 h-3 mr-1" /> Completed</Badge>;
      case 'in_progress':
        return <Badge tone="brand"><Clock className="w-3 h-3 mr-1" /> In Progress</Badge>;
      case 'checked_in':
        return <Badge tone="info"><CheckCircle2 className="w-3 h-3 mr-1" /> Checked In</Badge>;
      case 'confirmed':
        return <Badge tone="info">Confirmed</Badge>;
      case 'no_show':
        return <Badge tone="danger">No-show</Badge>;
      default:
        return <Badge tone="neutral">Booked</Badge>;
    }
  };

  return (
    <Card className="flex flex-col sm:flex-row overflow-hidden border border-slate-200 shadow-sm transition-all hover:shadow-md dark:border-white/10">
      <div className="bg-slate-50 dark:bg-surface-dark-muted p-5 sm:w-48 shrink-0 flex flex-col justify-center border-b sm:border-b-0 sm:border-r border-slate-200 dark:border-white/10 relative">
        {isToday && canManage && (
          <div className="absolute top-0 left-0 w-full h-1 bg-emerald-500" />
        )}
        <div className="text-sm font-semibold text-slate-500 uppercase tracking-wider mb-1">
          {date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Dhaka' })}
        </div>
        <div className="text-2xl font-bold text-slate-900 dark:text-white">
          {formatTime(a.scheduled_at)}
        </div>
        <div className="mt-2 text-xs font-medium text-slate-500 flex items-center gap-1">
          <CalendarDays className="w-3.5 h-3.5" />
          {date.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'Asia/Dhaka' })}
        </div>
      </div>

      <div className="p-5 flex-1 flex flex-col">
        <div className="flex justify-between items-start mb-2 gap-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white line-clamp-1">
              {formatDoctorName(a.doctor_name || 'Unknown')}
            </h3>
            <div className="flex items-center gap-2 mt-1">
              <span className="flex items-center gap-1 text-sm font-medium text-brand-600 dark:text-brand-400">
                <Stethoscope className="w-3.5 h-3.5" />
                {a.specialty || 'General'}
              </span>
              <span className="text-slate-300 dark:text-slate-600">•</span>
              <span className="flex items-center gap-1 text-sm text-slate-600 dark:text-slate-400">
                <Hash className="w-3.5 h-3.5" />
                Token #{a.token_number}
              </span>
            </div>
          </div>
          <div className="shrink-0">{getStatusBadge()}</div>
        </div>

        <div className="mt-auto pt-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300">
            {a.type === 'video' ? (
              <span className="flex items-center gap-1.5 px-2 py-1 rounded bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                <Video className="w-4 h-4" /> Video Consult
              </span>
            ) : (
              <span className="flex items-center gap-1.5 px-2 py-1 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
                <MapPin className="w-4 h-4" /> Clinic Visit
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {['confirmed', 'checked_in', 'in_progress', 'completed'].includes(a.status) && (
              <Button variant="ghost" size="sm" onClick={onMessage} className="gap-1.5 text-slate-600 hover:text-brand-600">
                <MessageSquare className="w-4 h-4" /> Message
              </Button>
            )}
            {isPast && a.status === 'completed' && (
              <Button variant="ghost" size="sm" onClick={onRate} className="gap-1.5 text-amber-600 hover:text-amber-700">
                <Star className={`w-4 h-4 ${feedback ? 'fill-amber-400 text-amber-400' : ''}`} />
                {feedback ? `Rated ${feedback.rating}/5` : 'Rate Visit'}
              </Button>
            )}
            {canManage && (
              <>
                <Button variant="ghost" size="sm" onClick={onReschedule} className="gap-1.5 text-slate-600 hover:text-brand-600">
                  <RotateCcw className="w-4 h-4" /> Reschedule
                </Button>
                <Button variant="ghost" size="sm" onClick={onCancel} className="gap-1.5 text-slate-500 hover:text-rose-600">
                  <XCircle className="w-4 h-4" /> Cancel
                </Button>
              </>
            )}

            {canJoin && (
              <Button size="sm" onClick={onJoin} className="gap-2 bg-[#1a4a8d] hover:bg-[#12366b]">
                <Video className="w-4 h-4" /> Join Call
              </Button>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

function RescheduleDialog({
  appointment,
  onClose,
}: {
  appointment: Appointment;
  onClose: () => void;
}) {
  const todayKey = useMemo(() => formatDhakaDateKey(new Date()), []);
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const reschedule = useRescheduleAppointment();

  const upcomingDays = useMemo(
    () => Array.from({ length: 30 }, (_, i) => addDhakaDays(todayKey, i)),
    [todayKey]
  );

  const { data: slots, isLoading, isError: slotsError, error: slotsErr } = useDoctorSlots(
    appointment.doctor_id,
    selectedDateKey,
    appointment.type,
    appointment.id
  );

  const availableSlots = useMemo(
    () => (slots ?? []).filter((slot) => slot.available),
    [slots]
  );

  const handleReschedule = () => {
    if (!selectedSlot) return;
    reschedule.mutate(
      { id: appointment.id, scheduledAt: selectedSlot },
      { onSuccess: onClose }
    );
  };

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-2xl rounded-2xl bg-white dark:bg-surface-dark shadow-xl max-h-[90vh] overflow-hidden">
        <div className="flex items-center justify-between p-5 border-b border-slate-100 dark:border-white/5">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Reschedule Appointment</h2>
            <p className="text-sm text-slate-500">Choose a new available time with {formatDoctorName(appointment.doctor_name || 'your doctor')}</p>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 rounded-full" aria-label="Close reschedule dialog">
            <XCircle className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto max-h-[65vh] space-y-5">
          <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none">
            {upcomingDays.map((dateKey) => {
              const date = new Date(`${dateKey}T12:00:00+06:00`);
              const selected = selectedDateKey === dateKey;
              return (
                <button
                  key={dateKey}
                  onClick={() => { setSelectedDateKey(dateKey); setSelectedSlot(null); }}
                  className={`flex flex-col items-center justify-center shrink-0 w-16 h-20 rounded-xl border ${
                    selected
                      ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                      : 'border-slate-200 dark:border-white/10'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase">{new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', weekday: 'short' }).format(date)}</span>
                  <span className="text-2xl font-bold">{new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', day: 'numeric' }).format(date)}</span>
                </button>
              );
            })}
          </div>

          {isLoading ? (
            <div className="p-8 text-center text-sm text-slate-500">Checking live availability...</div>
          ) : slotsError ? (
            <div role="alert" className="p-5 rounded-xl border border-rose-200 bg-rose-50/80 text-center text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200">
              {slotsErr instanceof Error ? slotsErr.message : 'Unable to load available slots right now.'}
            </div>
          ) : availableSlots.length === 0 ? (
            <div className="p-5 rounded-xl bg-slate-50 dark:bg-white/5 text-center text-sm text-slate-500">
              No available times on this date.
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {availableSlots.map((slot) => (
                <button
                  key={slot.slot_at}
                  onClick={() => setSelectedSlot(slot.slot_at)}
                  className={`py-2 px-1 rounded-lg border text-sm font-semibold ${
                    selectedSlot === slot.slot_at
                      ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                      : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {slotLabel(slot.slot_at)}
                </button>
              ))}
            </div>
          )}

          <div className="rounded-xl bg-brand-50 dark:bg-brand-900/20 p-4 text-sm text-brand-800 dark:text-brand-200">
            Your consultation type and existing fee stay unchanged. The server will re-check the chosen slot before applying the change.
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 p-5 border-t border-slate-100 dark:border-white/5">
          <Button variant="ghost" onClick={onClose}>Keep Current Time</Button>
          <Button onClick={handleReschedule} disabled={!selectedSlot || reschedule.isPending}>
            {reschedule.isPending ? 'Rescheduling...' : 'Confirm New Time'}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
