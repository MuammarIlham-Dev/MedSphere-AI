import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowRight, Calendar, CheckCircle2, Clock3, Lock, ShieldCheck } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { BLOOD_GROUPS, type BloodGroup } from '@/types';
import type { BloodDonorStatus } from '@/types/bloodNetwork';
import type { SaveDonorProfileInput } from '@/services/blood.service';
import {
  computeBloodDonorEligibility,
  formatCalendarDateDisplay,
  getTodayLocalIsoDate,
} from '@/lib/bloodEligibility';

interface BloodDonorStatusCardProps {
  donor: BloodDonorStatus | null | undefined;
  defaultBloodGroup?: BloodGroup | null;
  isSaving?: boolean;
  onSave: (input: SaveDonorProfileInput) => void;
  showNetworkLink?: boolean;
}

export function BloodDonorStatusCard({
  donor,
  defaultBloodGroup,
  isSaving = false,
  onSave,
  showNetworkLink = false,
}: BloodDonorStatusCardProps) {
  const bloodGroupId = useId();
  const lastDonationId = useId();
  const lastDonationHintId = useId();
  const availableId = useId();
  const shareNameId = useId();
  const sharePhoneId = useId();
  const privacyHintId = useId();

  const [bloodGroup, setBloodGroup] = useState<BloodGroup | ''>(
    donor?.blood_group ?? defaultBloodGroup ?? '',
  );
  const [isAvailable, setIsAvailable] = useState<boolean>(donor?.is_available ?? true);
  const [lastDonationInput, setLastDonationInput] = useState<string>('');
  const [shareName, setShareName] = useState<boolean>(donor?.share_name_with_hospitals ?? false);
  const [sharePhone, setSharePhone] = useState<boolean>(donor?.share_phone_with_hospitals ?? false);
  const [now, setNow] = useState<number>(() => Date.now());

  const donorId = donor?.id;
  const donorBloodGroup = donor?.blood_group;
  const donorIsAvailable = donor?.is_available;
  const donorShareName = donor?.share_name_with_hospitals;
  const donorSharePhone = donor?.share_phone_with_hospitals;
  const donorLastDonation = donor?.last_donation_at;

  useEffect(() => {
    if (donorId) {
      if (donorBloodGroup) setBloodGroup(donorBloodGroup);
      if (typeof donorIsAvailable === 'boolean') setIsAvailable(donorIsAvailable);
      setShareName(Boolean(donorShareName));
      setSharePhone(Boolean(donorSharePhone));
      setLastDonationInput(donorLastDonation ?? '');
    } else if (defaultBloodGroup) {
      setBloodGroup((prev) => prev || defaultBloodGroup);
    }
  }, [
    donorId,
    donorBloodGroup,
    donorIsAvailable,
    donorShareName,
    donorSharePhone,
    donorLastDonation,
    defaultBloodGroup,
  ]);

  const eligibility = computeBloodDonorEligibility(donor, now);

  useEffect(() => {
    if (!eligibility.inCooldown) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [eligibility.inCooldown]);

  const todayIso = getTodayLocalIsoDate(now);
  const effectivePreview =
    !donor && lastDonationInput
      ? computeBloodDonorEligibility(
          {
            last_donation_at: lastDonationInput,
            is_eligible: true,
            is_available: isAvailable,
          },
          now,
        )
      : eligibility;

  const isVisibleToHospitals = Boolean(donor && eligibility.eligible && donor.is_available);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bloodGroup) return;
    onSave({
      blood_group: bloodGroup,
      is_available: isAvailable,
      last_donation_at: eligibility.canSetInitialLastDonation ? (lastDonationInput || null) : null,
      share_name_with_hospitals: shareName,
      share_phone_with_hospitals: sharePhone,
    });
  };

  return (
    <Card
      className={
        isVisibleToHospitals
          ? 'border-emerald-200 dark:border-emerald-900/70'
          : eligibility.inCooldown
            ? 'border-amber-200 dark:border-amber-900/70'
            : undefined
      }
      data-reveal
    >
      <CardHeader
        title="Blood Donor Eligibility & 4-Month Timer"
        subtitle="Track your 4-month recovery window and control what hospitals see when you are eligible."
        action={
          showNetworkLink ? (
            <Link
              to="/app/blood-network"
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400"
            >
              <span>Blood Network</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          ) : undefined
        }
      />

      <form onSubmit={handleSubmit} className="space-y-5 p-5">
        {/* Status Banner + Live 4-Month Countdown */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-4 dark:border-white/10 dark:bg-white/5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {eligibility.state === 'unregistered' && (
                <Badge tone="neutral">NOT REGISTERED</Badge>
              )}
              {eligibility.state === 'eligible' && (
                <Badge tone="success">ELIGIBLE NOW</Badge>
              )}
              {eligibility.state === 'cooldown' && (
                <Badge tone="warning">4-MONTH COOLDOWN</Badge>
              )}
              {eligibility.state === 'deferred' && (
                <Badge tone="danger">
                  {eligibility.deferralType === 'permanent' ? 'PERMANENTLY DEFERRED' : 'TEMPORARILY DEFERRED'}
                </Badge>
              )}

              {isVisibleToHospitals ? (
                <Badge tone="info">VISIBLE TO HOSPITALS</Badge>
              ) : donor ? (
                <Badge tone="neutral">HIDDEN FROM HOSPITALS</Badge>
              ) : null}
            </div>

            {donor?.blood_group && (
              <span className="rounded-lg bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                Group {donor.blood_group} · {donor.donation_count} donation{donor.donation_count === 1 ? '' : 's'}
              </span>
            )}
          </div>

          {eligibility.state === 'unregistered' && (
            <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-300">
              Select your blood group and optional last donation date below to activate your 4-month eligibility tracker and receive compatible hospital emergency alerts.
            </p>
          )}

          {eligibility.state === 'deferred' && (
            <div className="mt-2.5 space-y-1 text-sm text-amber-800 dark:text-amber-300">
              <p className="font-medium">
                Your donor profile is currently deferred by a blood service screening.
              </p>
              {eligibility.deferralReason && (
                <p className="text-xs">Reason: {eligibility.deferralReason}</p>
              )}
              {eligibility.deferralEligibleAfter && (
                <p className="text-xs">
                  Eligible after: {formatCalendarDateDisplay(eligibility.deferralEligibleAfter)}
                </p>
              )}
            </div>
          )}

          {eligibility.state === 'cooldown' && eligibility.nextEligibleDate && (
            <div className="mt-3 space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-200">
                  <Clock3 className="h-4 w-4 text-amber-500" aria-hidden="true" />
                  <span>Next eligibility countdown:</span>
                  <strong className="font-mono text-base text-slate-900 dark:text-white" data-testid="donor-countdown">
                    {eligibility.days}d {String(eligibility.hours).padStart(2, '0')}:
                    {String(eligibility.minutes).padStart(2, '0')}:
                    {String(eligibility.seconds).padStart(2, '0')}
                  </strong>
                </p>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Eligible on <strong>{formatCalendarDateDisplay(eligibility.nextEligibleDate)}</strong>
                </span>
              </div>

              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                  <div
                    className="h-full rounded-full bg-amber-500 transition-[width] duration-300"
                    style={{ width: `${eligibility.progressPct}%` }}
                  />
                </div>
                <progress
                  className="visually-hidden"
                  max={100}
                  value={eligibility.progressPct}
                  aria-label="4-month blood donation recovery progress"
                />
                <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    Last donated:{' '}
                    {eligibility.lastDonationDate
                      ? formatCalendarDateDisplay(eligibility.lastDonationDate)
                      : '—'}
                  </span>
                  <span>{eligibility.progressPct}% of 4 months complete</span>
                </div>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAvailable
                  ? 'You will automatically become visible to hospitals in your city when the 4-month timer reaches zero.'
                  : 'Availability is paused — check Available below if you want to become visible automatically after the timer completes.'}
              </p>
            </div>
          )}

          {eligibility.state === 'eligible' && (
            <div className="mt-2.5 space-y-1">
              <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {donor?.is_available
                    ? 'You are eligible and visible to verified hospitals in your city for blood broadcasts.'
                    : 'Your 4-month cooldown is clear, but hospital visibility is currently paused.'}
                </span>
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Last donated:{' '}
                {eligibility.lastDonationDate
                  ? formatCalendarDateDisplay(eligibility.lastDonationDate)
                  : 'No prior donation recorded'}
              </p>
            </div>
          )}
        </div>

        {/* Inputs: Blood Group & One-Time Initial Last Donation Date */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor={bloodGroupId}
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Blood group
            </label>
            <select
              id={bloodGroupId}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-surface px-3 py-2.5 text-sm dark:border-white/15 dark:bg-surface-dark-muted"
              value={bloodGroup}
              onChange={(e) => setBloodGroup(e.target.value as BloodGroup)}
            >
              <option value="">Select blood group</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor={lastDonationId}
              className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              <Calendar className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
              <span>Last donation date</span>
            </label>

            {eligibility.canSetInitialLastDonation ? (
              <div className="mt-1 space-y-1.5">
                <p id={lastDonationHintId} className="text-[11px] text-slate-500 dark:text-slate-400">
                  One-time onboarding entry if you donated recently outside MedSphere (leave blank if never donated).
                </p>
                <div className="flex items-center gap-2">
                  <input
                    id={lastDonationId}
                    type="date"
                    min="1900-01-01"
                    max={todayIso}
                    aria-describedby={lastDonationHintId}
                    value={lastDonationInput}
                    onChange={(e) => setLastDonationInput(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-surface px-3 py-2 text-sm dark:border-white/15 dark:bg-surface-dark-muted"
                  />
                  {lastDonationInput && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setLastDonationInput('')}
                    >
                      Clear
                    </Button>
                  )}
                </div>
                {!donor && lastDonationInput && effectivePreview.inCooldown && effectivePreview.nextEligibleDate && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    4-month cooldown will run until {formatCalendarDateDisplay(effectivePreview.nextEligibleDate)}.
                  </p>
                )}
              </div>
            ) : (
              <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
                <Lock className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-medium">
                    {donor?.last_donation_at ? formatCalendarDateDisplay(donor.last_donation_at) : '—'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {donor?.last_donation_recorded_by_self
                      ? 'Initial record locked · Future donations recorded by blood banks'
                      : 'Verified by blood service · Updates on confirmed donations'}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Availability + Privacy Opt-In Controls */}
        <fieldset className="space-y-2 rounded-xl border border-slate-200/80 p-3.5 dark:border-white/10">
          <legend className="px-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
            Hospital Visibility &amp; Privacy Controls
          </legend>
          <p id={privacyHintId} className="text-xs text-slate-500 dark:text-slate-400">
            When you are eligible and available, verified hospitals in your city can see your blood group. Your name and phone number remain hidden unless you opt in below.
          </p>

          <label
            htmlFor={availableId}
            className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-white/5"
          >
            <span className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200">
              <Activity className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
              <span>Available for emergency broadcasts &amp; eligible donor list</span>
            </span>
            <input
              id={availableId}
              type="checkbox"
              aria-describedby={privacyHintId}
              checked={isAvailable}
              onChange={(e) => setIsAvailable(e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
          </label>

          <label
            htmlFor={shareNameId}
            className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-white/5"
          >
            <span className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200">
              <ShieldCheck className="h-4 w-4 shrink-0 text-brand-500" aria-hidden="true" />
              <span>Show my full name to hospitals in the eligible donor list</span>
            </span>
            <input
              id={shareNameId}
              type="checkbox"
              aria-describedby={privacyHintId}
              checked={shareName}
              onChange={(e) => setShareName(e.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
          </label>

          <label
            htmlFor={sharePhoneId}
            className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-white/5"
          >
            <span className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200">
              <ShieldCheck className="h-4 w-4 shrink-0 text-brand-500" aria-hidden="true" />
              <span>Show my phone number to hospitals in the eligible donor list</span>
            </span>
            <input
              id={sharePhoneId}
              type="checkbox"
              aria-describedby={privacyHintId}
              checked={sharePhone}
              onChange={(e) => setSharePhone(e.target.checked)}
              className="h-4 w-4 accent-brand-600"
            />
          </label>
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Final medical screening always remains with the hospital or blood service.
          </p>
          <Button type="submit" loading={isSaving} disabled={!bloodGroup}>
            {donor ? 'Save donor preferences' : 'Join blood network'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
