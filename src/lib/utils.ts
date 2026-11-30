import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { DoctorSchedule, TimeSlot } from '@/types';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export const formatDate = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));

export const formatDateTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export const formatTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export function timeAgo(iso: string): string {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const initials = (name: string) =>
  name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();

const DOCTOR_TITLE_PREFIX_RE = /^(?:prof\.?|professor|assoc\.?|asst\.?|dr\.?|brig\.?|col\.?|maj\.?|lt\.?|capt\.?)(?:\s|$)/i;
const DOCTOR_TITLE_TOKEN_RE = /^(?:prof|professor|assoc|asst|dr|brig|gen|col|maj|lt|capt)\.?$/i;

export function formatDoctorName(name?: string | null): string {
  const trimmed = name?.trim() ?? '';
  if (!trimmed) return 'Doctor';
  return DOCTOR_TITLE_PREFIX_RE.test(trimmed) ? trimmed : `Dr. ${trimmed}`;
}

export function doctorInitials(name?: string | null): string {
  const tokens = (name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let start = 0;
  while (start < tokens.length && DOCTOR_TITLE_TOKEN_RE.test(tokens[start]!)) {
    start += 1;
  }

  const parts = tokens.slice(start);
  if (parts.length === 0) return 'DR';
  if (parts.length === 1) return (parts[0]![0] ?? 'D').toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase() || 'DR';
}

/** Build bookable slots for a date from schedules minus taken start-times. */
export function generateSlots(
  schedules: DoctorSchedule[],
  taken: string[],
  dateInput: Date | string,
  timezoneOffset: string = '+06:00',
): TimeSlot[] {
  const dateISO = typeof dateInput === 'string' ? dateInput : dateInput.toISOString().split('T')[0];
  const [year, month, day] = dateISO!.split('-').map(Number);
  const d = new Date(year!, month! - 1, day!, 12, 0, 0);
  const weekday = d.getDay(); 

  const slots: TimeSlot[] = [];
  for (const s of schedules.filter((x) => x.weekday === weekday && x.is_active)) {
    const [sh, sm] = s.start_time.split(':').map(Number);
    const [eh, em] = s.end_time.split(':').map(Number);
    
    let cursorTime = new Date(`${dateISO}T${sh?.toString().padStart(2, '0')}:${sm?.toString().padStart(2, '0')}:00${timezoneOffset}`).getTime();
    const endTime = new Date(`${dateISO}T${eh?.toString().padStart(2, '0')}:${em?.toString().padStart(2, '0')}:00${timezoneOffset}`).getTime();

    while (cursorTime < endTime) {
      const slotEnd = cursorTime + s.slot_minutes * 60_000;
      slots.push({
        start: new Date(cursorTime).toISOString(),
        end: new Date(slotEnd).toISOString(),
        type: s.type,
        available: !taken.some((t) => new Date(t).getTime() === cursorTime) && cursorTime > Date.now(),
      });
      cursorTime = slotEnd;
    }
  }
  return slots;
}

export const isReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

