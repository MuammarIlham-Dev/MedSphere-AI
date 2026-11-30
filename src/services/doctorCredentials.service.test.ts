import { describe, it, expect, vi, beforeEach } from 'vitest';
import { doctorService } from './doctor.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
    auth: {
      getUser: vi.fn(),
    },
    storage: {
      from: vi.fn(),
    },
  },
}));

describe('doctor.service workflows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated or invalid credential uploads cleanly', async () => {
    const file = new File(['bad'], 'license.txt', { type: 'text/plain' });

    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: null }, error: null } as never);
    await expect(
      doctorService.uploadCredential({ credentialType: 'medical_license', file }),
    ).rejects.toMatchObject({ code: 'AUTH' });

    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'd1' } }, error: null } as never);
    await expect(
      doctorService.uploadCredential({ credentialType: 'medical_license', file }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('loads doctor profile, applies for onboarding, searches verified doctors, and computes slots', async () => {
    const maybeSingle = vi.fn().mockResolvedValueOnce({ data: { id: 'doc-1' }, error: null });
    const insertChain = vi.fn().mockResolvedValueOnce({ data: { id: 'doc-1' }, error: null });
    const searchLimit = vi.fn().mockResolvedValueOnce({
      data: [
        {
          id: 'doc-1',
          specialty: 'Cardiology',
          experience_years: 8,
          consultation_fee: 1000,
          rating_avg: 4.9,
          rating_count: 10,
          video_enabled: true,
          clinic_enabled: true,
          languages: ['English'],
          profiles: { full_name: 'Dr. Hasan', avatar_url: '', gender: 'male' },
          hospitals: { name: 'DMC', city: 'Dhaka' },
        },
      ],
      error: null,
    });
    const scheduleEq = vi.fn().mockResolvedValueOnce({ data: [], error: null });
    const apptNot = vi.fn().mockResolvedValueOnce({ data: [], error: null });

    vi.mocked(supabase.from)
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle }) }) } as never)
      .mockReturnValueOnce({ insert: insertChain } as never)
      .mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnValue({ limit: searchLimit }),
          contains: vi.fn().mockReturnThis(),
          ilike: vi.fn().mockReturnThis(),
        }),
      } as never)
      .mockReturnValueOnce({ select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: scheduleEq }) }) } as never)
      .mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            gte: vi.fn().mockReturnValue({ lte: vi.fn().mockReturnValue({ not: apptNot }) }),
          }),
        }),
      } as never);

    expect((await doctorService.getMyDoctor('u1'))?.id).toBe('doc-1');
    await doctorService.apply('u1', {
      specialty: 'Cardiology',
      license_no: 'BMDC-1234',
      experience_years: 8,
      qualifications: ['MBBS', 'MD'],
      consultation_fee: 1000,
    });
    const found = await doctorService.search({});
    expect(found[0]?.full_name).toBe('Dr. Hasan');
    expect(await doctorService.slots('doc-1', '2099-01-08')).toEqual([]);
  });
});
