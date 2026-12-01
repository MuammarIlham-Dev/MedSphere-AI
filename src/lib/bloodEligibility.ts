import type { BloodDonorStatus } from '@/types/bloodNetwork';

export const EMERGENCY_REASON_PRESETS = [
  'Accident / Trauma',
  'Pregnancy / Maternity',
  'Major Surgery',
  'Critical Anemia / ICU',
  'Other Emergency',
] as const;

export const BROADCAST_TIME_PRESETS = [
  { label: 'Within 1 hour', minutes: 60 },
  { label: 'Within 6 hours', minutes: 360 },
  { label: 'Within 24 hours', minutes: 1440 },
  { label: 'Within 1 week', minutes: 10080 },
] as const;

type TemporalPlainDate = {
  year: number;
  month: number;
  day: number;
  add: (duration: { months: number }, options?: { overflow: 'constrain' | 'reject' }) => TemporalPlainDate;
  toPlainDateTime: (plainTime: string) => {
    toZonedDateTime: (timeZone: string) => { epochMilliseconds: number };
  };
  toString: () => string;
};

type TemporalGlobal = {
  PlainDate: {
    from: (value: string) => TemporalPlainDate;
  };
  Now: {
    plainDateISO: (timeZone?: string) => TemporalPlainDate;
    timeZoneId: () => string;
  };
};

function getTemporal(): TemporalGlobal | null {
  const candidate = (globalThis as { Temporal?: TemporalGlobal }).Temporal;
  return candidate && typeof candidate.PlainDate?.from === 'function' ? candidate : null;
}

function parseCalendarDate(dateStr: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(year, month - 1, day);
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) {
    return null;
  }
  return { year, month, day };
}

function formatCalendarDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Return today's local YYYY-MM-DD calendar date without UTC shift. */
export function getTodayLocalIsoDate(nowMs = Date.now()): string {
  const temporal = getTemporal();
  if (temporal && nowMs === Date.now()) {
    return temporal.Now.plainDateISO().toString();
  }
  const d = new Date(nowMs);
  return formatCalendarDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** Add calendar months to a YYYY-MM-DD date with end-of-month clamping (e.g. Oct 31 + 4m -> Feb 28/29). */
export function addCalendarMonths(dateStr: string, months: number): string | null {
  const temporal = getTemporal();
  if (temporal) {
    try {
      return temporal.PlainDate.from(dateStr).add({ months }, { overflow: 'constrain' }).toString();
    } catch {
      return null;
    }
  }
  const parsed = parseCalendarDate(dateStr);
  if (!parsed) return null;
  const zeroBasedMonth = parsed.month - 1 + months;
  const targetYear = parsed.year + Math.floor(zeroBasedMonth / 12);
  const targetMonth = ((zeroBasedMonth % 12) + 12) % 12 + 1;
  const lastDayOfTargetMonth = new Date(targetYear, targetMonth, 0).getDate();
  const clampedDay = Math.min(parsed.day, lastDayOfTargetMonth);
  return formatCalendarDate(targetYear, targetMonth, clampedDay);
}

/** Convert a YYYY-MM-DD calendar date to midnight local epoch milliseconds. */
function calendarDateStartEpochMs(dateStr: string): number | null {
  const temporal = getTemporal();
  if (temporal) {
    try {
      const tz = temporal.Now.timeZoneId();
      return temporal.PlainDate.from(dateStr)
        .toPlainDateTime('00:00:00')
        .toZonedDateTime(tz)
        .epochMilliseconds;
    } catch {
      // Fall through to local Date construction
    }
  }
  const parsed = parseCalendarDate(dateStr);
  if (!parsed) return null;
  return new Date(parsed.year, parsed.month - 1, parsed.day, 0, 0, 0, 0).getTime();
}

/** Format a YYYY-MM-DD calendar date safely without timezone-induced off-by-one shifts. */
export function formatCalendarDateDisplay(dateStr: string): string {
  const parsed = parseCalendarDate(dateStr);
  if (!parsed) return dateStr;
  const localMidday = new Date(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(localMidday);
}

export type BloodEligibilityState = 'unregistered' | 'deferred' | 'cooldown' | 'eligible';

export interface BloodEligibilitySummary {
  state: BloodEligibilityState;
  eligible: boolean;
  isDeferred: boolean;
  inCooldown: boolean;
  lastDonationDate: string | null;
  nextEligibleDate: string | null;
  canSetInitialLastDonation: boolean;
  remainingMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  progressPct: number;
  deferralReason: string | null;
  deferralEligibleAfter: string | null;
  deferralType: 'temporary' | 'permanent' | null;
}

/** Derive 4-month recovery countdown, deferral status, and hospital visibility readiness. */
export function computeBloodDonorEligibility(
  donor: Partial<BloodDonorStatus> | null | undefined,
  nowMs = Date.now(),
): BloodEligibilitySummary {
  if (!donor) {
    return {
      state: 'unregistered',
      eligible: false,
      isDeferred: false,
      inCooldown: false,
      lastDonationDate: null,
      nextEligibleDate: null,
      canSetInitialLastDonation: true,
      remainingMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      progressPct: 0,
      deferralReason: null,
      deferralEligibleAfter: null,
      deferralType: null,
    };
  }

  const lastDonationDate = donor.last_donation_at ?? null;
  const nextEligibleDate = lastDonationDate ? addCalendarMonths(lastDonationDate, 4) : null;
  const startMs = lastDonationDate ? calendarDateStartEpochMs(lastDonationDate) : null;
  const targetMs = nextEligibleDate ? calendarDateStartEpochMs(nextEligibleDate) : null;

  const remainingMs = targetMs !== null ? Math.max(0, targetMs - nowMs) : 0;
  const inCooldown = targetMs !== null && remainingMs > 0;
  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  let progressPct = 100;
  if (inCooldown && startMs !== null && targetMs !== null) {
    const span = Math.max(1, targetMs - startMs);
    progressPct = Math.min(100, Math.max(0, Math.round(((nowMs - startMs) / span) * 100)));
  }

  const hasExplicitDeferral = donor.has_active_deferral === true;
  const manualSuspensionWithoutLastDonation =
    !lastDonationDate && donor.is_eligible === false;
  const isDeferred = hasExplicitDeferral || manualSuspensionWithoutLastDonation;

  const eligible = !isDeferred && !inCooldown;
  const state: BloodEligibilityState = isDeferred
    ? 'deferred'
    : inCooldown
      ? 'cooldown'
      : 'eligible';

  return {
    state,
    eligible,
    isDeferred,
    inCooldown,
    lastDonationDate,
    nextEligibleDate,
    canSetInitialLastDonation: !lastDonationDate && (donor.donation_count ?? 0) === 0,
    remainingMs,
    days,
    hours,
    minutes,
    seconds,
    progressPct,
    deferralReason: donor.deferral_reason ?? null,
    deferralEligibleAfter: donor.deferral_eligible_after ?? null,
    deferralType: donor.deferral_type ?? null,
  };
}

/** Format remaining window until a broadcast deadline/expiry timestamp. */
export function formatBroadcastRemaining(isoTimestamp: string, nowMs = Date.now()): string {
  const remaining = new Date(isoTimestamp).getTime() - nowMs;
  if (!Number.isFinite(remaining) || remaining <= 0) return 'Expired';
  const totalMinutes = Math.floor(remaining / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${Math.max(1, minutes)}m left`;
}

/** Convert a future offset in minutes into a `datetime-local` input value (YYYY-MM-DDTHH:MM). */
export function minutesFromNowToLocalDateTime(minutes: number, nowMs = Date.now()): string {
  const target = new Date(nowMs + minutes * 60_000);
  const y = target.getFullYear();
  const m = String(target.getMonth() + 1).padStart(2, '0');
  const d = String(target.getDate()).padStart(2, '0');
  const hh = String(target.getHours()).padStart(2, '0');
  const mm = String(target.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}
