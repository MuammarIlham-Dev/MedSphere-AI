import { describe, it, expect, vi, beforeEach } from 'vitest';
import { organService } from './organ.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: {
      getUser: vi.fn(),
    },
  },
}));

describe('organ.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registerDonor uses the authoritative donor pledge RPC', async () => {
    const mockDonor = {
      id: 'donor-123',
      profile_id: 'u1',
      blood_group: 'A+',
      organs: ['heart'],
      hla: [],
      consent: 'pending',
    };
    vi.mocked(supabase.rpc).mockResolvedValue({ data: mockDonor, error: null } as never);

    const result = await organService.registerDonor({
      blood_group: 'A+',
      organs: ['heart'],
      hla: [],
    });

    expect(supabase.rpc).toHaveBeenCalledWith('register_organ_donor_pledge', {
      p_blood_group: 'A+',
      p_organs: ['heart'],
      p_hla: [],
    });
    expect(result).toEqual(mockDonor);
  });

  it('withdrawConsent uses the dedicated consent-withdrawal RPC', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { id: 'donor-123', consent: 'withdrawn' },
      error: null,
    } as never);

    await organService.withdrawConsent('donor-123');

    expect(supabase.rpc).toHaveBeenCalledWith('withdraw_organ_consent', {
      p_donor_id: 'donor-123',
    });
  });
  it('review routes match decisions through the server-authorized RPC', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { id: 'match-1', status: 'accepted' },
      error: null,
    } as never);

    await organService.review('match-1', true, 'Clinical review completed');

    expect(supabase.rpc).toHaveBeenCalledWith('review_organ_match', {
      p_match_id: 'match-1',
      p_approve: true,
      p_notes: 'Clinical review completed',
    });
    expect(supabase.from).not.toHaveBeenCalledWith('organ_matches');
  });

  it('registerRecipient invokes the coordinator-only register_organ_recipient RPC', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { id: 'rec-1', status: 'waiting' },
      error: null,
    } as never);

    await organService.registerRecipient({
      blood_group: 'O+',
      organ_needed: 'kidney',
      urgency: 'high',
      hla: ['A*02:01'],
      digital_health_id: 'MS-100200',
      city: 'Dhaka',
    });

    expect(supabase.rpc).toHaveBeenCalledWith('register_organ_recipient', {
      p_blood_group: 'O+',
      p_organ_needed: 'kidney',
      p_urgency: 'high',
      p_hla: ['A*02:01'],
      p_age: null,
      p_city: 'Dhaka',
      p_diagnosis: null,
      p_hospital_id: null,
      p_digital_health_id: 'MS-100200',
      p_profile_id: null,
      p_meld_score: null,
    });
    expect(supabase.from).not.toHaveBeenCalledWith('organ_recipients');
  });

  it('routes matching, consent grants, stats, and transplant schedules through coordinator RPCs', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: { id: 'donor-1', consent: 'granted' }, error: null } as never)
      .mockResolvedValueOnce({ data: 3, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'sched-1' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'sched-1', status: 'completed' }, error: null } as never)
      .mockResolvedValueOnce({ data: { donors: 4, waiting: 9, proposed: 2, accepted: 1, transplanted: 1, byOrgan: [] }, error: null } as never);

    await organService.grantDonorConsent('donor-1', 'file-1');
    expect(await organService.runMatching('donor-1')).toBe(3);
    await organService.createTransplantSchedule({ matchId: 'm1', hospitalId: 'h1', scheduledAt: '2026-12-05T09:00:00Z' });
    await organService.updateTransplantSchedule({ scheduleId: 'sched-1', status: 'completed', outcomeNotes: 'Success' });
    const stats = await organService.stats();
    expect(stats.donors).toBe(4);
  });

  it('lists donors, matches, and schedules and validates consent document uploads', async () => {
    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: null }, error: null } as never);
    const badFile = new File(['abc'], 'bad.exe', { type: 'application/octet-stream' });
    await expect(organService.uploadConsentDocument(badFile)).rejects.toMatchObject({ code: 'AUTH' });

    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null } as never);
    await expect(organService.uploadConsentDocument(badFile)).rejects.toMatchObject({ code: 'VALIDATION' });

    const limit = vi.fn()
      .mockResolvedValueOnce({ data: [{ id: 'd1', profiles: { full_name: 'Karim' } }], error: null })
      .mockResolvedValueOnce({
        data: [{ id: 'm1', organ_donors: { profiles: { full_name: 'Karim' } }, organ_recipients: { priority_score: 80, profiles: { full_name: 'Nadia' } } }],
        error: null,
      })
      .mockResolvedValueOnce({ data: [{ id: 's1', hospitals: { name: 'DMCH' }, organ_matches: { organ: 'kidney' } }], error: null });

    vi.mocked(supabase.from).mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnValue({ limit }),
      maybeSingle: vi.fn().mockResolvedValueOnce({ data: { id: 'd1' }, error: null }),
    } as never);

    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null } as never);
    expect((await organService.getOrganDonorProfile())?.id).toBe('d1');
    expect((await organService.listDonors())[0]?.full_name).toBe('Karim');
    expect((await organService.listMatches())[0]?.recipient_priority).toBe(80);
    expect((await organService.listTransplantSchedules())[0]?.hospital_name).toBe('DMCH');
  });

  it('lists verified hospitals, updates organ custody transit, and encodes optional MELD score on recipient registration', async () => {
    vi.mocked(supabase.from).mockReturnValueOnce({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue({
              data: [{ id: 'hosp-1', name: 'Square Hospital', city: 'Dhaka' }],
              error: null,
            }),
          }),
        }),
      }),
    } as never);

    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: { id: 'match-1', transit_stage: 'procured' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'rec-2', status: 'waiting' }, error: null } as never);

    const hospitals = await organService.listVerifiedHospitals();
    expect(hospitals).toEqual([{ id: 'hosp-1', name: 'Square Hospital', city: 'Dhaka' }]);

    await organService.updateTransit({ matchId: 'match-1', stage: 'procured', notes: 'Cold storage 4C' });
    expect(supabase.rpc).toHaveBeenCalledWith('update_organ_transit', {
      p_match_id: 'match-1',
      p_stage: 'procured',
      p_procured_at: null,
      p_notes: 'Cold storage 4C',
    });

    await organService.registerRecipient({
      blood_group: 'A+',
      organ_needed: 'liver',
      urgency: 'critical',
      hla: ['A*02:01', 'B*07:02'],
      digital_health_id: 'MSH-777',
      hospital_id: 'hosp-1',
      meld_score: 31,
      diagnosis: 'Decompensated cirrhosis',
    });
    expect(supabase.rpc).toHaveBeenLastCalledWith('register_organ_recipient', {
      p_blood_group: 'A+',
      p_organ_needed: 'liver',
      p_urgency: 'critical',
      p_hla: ['A*02:01', 'B*07:02'],
      p_age: null,
      p_city: null,
      p_diagnosis: 'Decompensated cirrhosis',
      p_hospital_id: 'hosp-1',
      p_digital_health_id: 'MSH-777',
      p_profile_id: null,
      p_meld_score: 31,
    });
  });

});
