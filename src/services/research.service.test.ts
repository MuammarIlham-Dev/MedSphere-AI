import { describe, it, expect, vi, beforeEach } from 'vitest';
import { researchService } from './research.service';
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

describe('research.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('validates title and purpose boundaries and fails closed when unauthenticated', async () => {
    await expect(researchService.submitStudy('ab', 'Valid purpose length over 10 chars'))
      .rejects.toMatchObject({ code: 'INVALID_STUDY_TITLE' });
    await expect(researchService.submitStudy('Valid Study', 'short'))
      .rejects.toMatchObject({ code: 'INVALID_STUDY_PURPOSE' });

    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: null }, error: null } as never);
    await expect(researchService.submitStudy('Dengue Trend', 'Longitudinal regional surveillance study'))
      .rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('submits validated study and queries k-anonymous cohort stats via RPC', async () => {
    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'res-1' } }, error: null } as never);
    const single = vi.fn().mockResolvedValueOnce({ data: { id: 'study-1', title: 'Dengue Trend', status: 'pending' }, error: null });
    vi.mocked(supabase.from).mockReturnValue({
      insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single }) }),
    } as never);

    const study = await researchService.submitStudy('  Dengue Trend  ', '  Longitudinal surveillance across divisions  ');
    expect(study.id).toBe('study-1');

    vi.mocked(supabase.rpc).mockResolvedValueOnce({
      data: [{ region_id: 'Dhaka', diagnosis: 'Dengue', patient_count: 14 }],
      error: null,
    } as never);

    const stats = await researchService.getCohortStats('study-1', 'Dhaka', 'Dengue');
    expect(supabase.rpc).toHaveBeenCalledWith('get_anonymized_cohort_stats', {
      p_study_id: 'study-1',
      p_region: 'Dhaka',
      p_diagnosis: 'Dengue',
    });
    expect(stats[0]?.patient_count).toBe(14);
  });
});
