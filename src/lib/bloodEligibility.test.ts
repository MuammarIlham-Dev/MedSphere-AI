import { describe, it, expect } from 'vitest';
import {
  addCalendarMonths,
  computeBloodDonorEligibility,
  formatBroadcastRemaining,
} from './bloodEligibility';

describe('bloodEligibility', () => {
  it('adds 4 calendar months with end-of-month clamping', () => {
    expect(addCalendarMonths('2026-08-01', 4)).toBe('2026-12-01');
    expect(addCalendarMonths('2025-10-31', 4)).toBe('2026-02-28');
    expect(addCalendarMonths('2023-10-31', 4)).toBe('2024-02-29');
  });

  it('returns unregistered state when no donor record exists', () => {
    const res = computeBloodDonorEligibility(null, new Date(2026, 11, 1, 12, 0, 0).getTime());
    expect(res.state).toBe('unregistered');
    expect(res.eligible).toBe(false);
    expect(res.canSetInitialLastDonation).toBe(true);
  });

  it('computes 4-month cooldown countdown even when is_eligible flag is false', () => {
    const nowMs = new Date(2026, 11, 1, 12, 0, 0).getTime(); // 2026-12-01 12:00 local
    const res = computeBloodDonorEligibility(
      {
        id: 'd1',
        profile_id: 'u1',
        blood_group: 'O+',
        last_donation_at: '2026-10-01',
        donation_count: 1,
        is_eligible: false,
        is_available: true,
        share_name_with_hospitals: false,
        share_phone_with_hospitals: false,
      },
      nowMs,
    );

    expect(res.state).toBe('cooldown');
    expect(res.eligible).toBe(false);
    expect(res.inCooldown).toBe(true);
    expect(res.nextEligibleDate).toBe('2027-02-01');
    expect(res.canSetInitialLastDonation).toBe(false);
    expect(res.days).toBeGreaterThan(55);
    expect(res.progressPct).toBeGreaterThan(0);
    expect(res.progressPct).toBeLessThan(100);
  });

  it('automatically marks donor eligible once 4 months pass without an active deferral', () => {
    const nowMs = new Date(2026, 11, 1, 0, 5, 0).getTime(); // 2026-12-01 00:05 local
    const res = computeBloodDonorEligibility(
      {
        id: 'd1',
        profile_id: 'u1',
        blood_group: 'A+',
        last_donation_at: '2026-08-01',
        donation_count: 2,
        is_eligible: false,
        is_available: true,
        has_active_deferral: false,
      },
      nowMs,
    );

    expect(res.state).toBe('eligible');
    expect(res.eligible).toBe(true);
    expect(res.inCooldown).toBe(false);
    expect(res.progressPct).toBe(100);
  });

  it('keeps donor deferred when has_active_deferral is true even after 4 months', () => {
    const nowMs = new Date(2026, 11, 1, 12, 0, 0).getTime();
    const res = computeBloodDonorEligibility(
      {
        id: 'd1',
        profile_id: 'u1',
        blood_group: 'B+',
        last_donation_at: '2026-01-01',
        donation_count: 1,
        is_eligible: false,
        is_available: false,
        has_active_deferral: true,
        deferral_type: 'temporary',
        deferral_reason: 'Low hemoglobin',
        deferral_eligible_after: '2027-01-15',
      },
      nowMs,
    );

    expect(res.state).toBe('deferred');
    expect(res.isDeferred).toBe(true);
    expect(res.eligible).toBe(false);
    expect(res.deferralReason).toBe('Low hemoglobin');
  });

  it('formats broadcast remaining windows accurately', () => {
    const base = new Date('2026-12-01T12:00:00Z').getTime();
    expect(formatBroadcastRemaining('2026-12-01T12:45:00Z', base)).toBe('45m left');
    expect(formatBroadcastRemaining('2026-12-01T15:20:00Z', base)).toBe('3h 20m left');
    expect(formatBroadcastRemaining('2026-12-03T16:00:00Z', base)).toBe('2d 4h left');
    expect(formatBroadcastRemaining('2026-12-01T11:50:00Z', base)).toBe('Expired');
  });
});
