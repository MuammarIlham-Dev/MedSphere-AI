import { describe, it, expect, vi, beforeEach } from 'vitest';
import { bloodService } from './blood.service';
import { supabase } from '@/lib/supabase';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: {
      getUser: vi.fn(),
    }
  }
}));

describe('blood.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registerAsDonor updates donor eligibility in database', async () => {
    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null } as never);
    
    const mockUpsert = vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { id: 'd1' }, error: null }) }) });
    vi.mocked(supabase.from).mockReturnValue({ upsert: mockUpsert } as never);

    await bloodService.registerAsDonor({ blood_group: 'A+', is_available: true });

    expect(supabase.from).toHaveBeenCalledWith('blood_donors');
    expect(mockUpsert).toHaveBeenCalledWith({
      profile_id: 'u1',
      blood_group: 'A+',
      is_available: true
    }, { onConflict: 'profile_id' });
  });

  it('routes physical inventory changes through the authorized RPC', async () => {
    const mockRpc = vi.fn().mockResolvedValue({
      data: { bank_id: 'b1', blood_group: 'A+', units_available: 8, units_reserved: 2 },
      error: null
    });
    vi.mocked(supabase.rpc).mockImplementation(mockRpc as never);

    await bloodService.upsertInventory([{ bank_id: 'b1', blood_group: 'A+', units_available: 8 }]);

    expect(mockRpc).toHaveBeenCalledWith('set_blood_inventory', {
      p_bank_id: 'b1',
      p_blood_group: 'A+',
      p_units_available: 8
    });
  });

  it('createRequest calls create_blood_bank_request RPC with explicit fields', async () => {
    const mockRpc = vi.fn().mockResolvedValue({ data: { id: 'req1' }, error: null });
    vi.mocked(supabase.rpc).mockImplementation(mockRpc as never);

    await bloodService.createRequest({
      patient_name: 'John Doe',
      blood_group: 'O-',
      units: 2,
      urgency: 'critical',
    });

    expect(mockRpc).toHaveBeenCalledWith('create_blood_bank_request', {
      p_patient_name: 'John Doe',
      p_blood_group: 'O-',
      p_units: 2,
      p_urgency: 'critical',
      p_needed_by: null,
      p_notes: null,
    });
  });

  it('manages blood component unit bags and donor deferrals through RPCs and scoped queries', async () => {
    vi.mocked(supabase.from).mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue({ data: [{ id: 'bag-1', bag_code: 'BAG-1' }], error: null }),
          }),
        }),
      }),
    } as never);

    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: { id: 'bag-1', bag_code: 'BAG-1' }, error: null } as never)
      .mockResolvedValueOnce({ data: { id: 'def-1', deferral_type: 'temporary' }, error: null } as never);

    const bags = await bloodService.unitBags('bank-1');
    expect(bags).toHaveLength(1);

    await bloodService.addUnitBag({
      bankId: 'bank-1',
      bagCode: 'BAG-1',
      bloodGroup: 'O+',
      componentType: 'prbc',
      expiresAt: '2026-12-20',
      ttiStatus: 'cleared',
      crossmatchPatientDhi: 'MSH-222',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('add_blood_unit_bag', {
      p_bank_id: 'bank-1',
      p_bag_code: 'BAG-1',
      p_blood_group: 'O+',
      p_component_type: 'prbc',
      p_expires_at: '2026-12-20',
      p_tti_status: 'cleared',
      p_crossmatch_patient_dhi: 'MSH-222',
    });

    await bloodService.recordDonorDeferral({
      bankId: 'bank-1',
      donorDhi: 'MSH-999',
      deferralType: 'temporary',
      reason: 'Recent malaria travel',
      eligibleAfter: '2027-01-15',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('record_donor_deferral', {
      p_bank_id: 'bank-1',
      p_donor_dhi: 'MSH-999',
      p_deferral_type: 'temporary',
      p_reason: 'Recent malaria travel',
      p_eligible_after: '2027-01-15',
    });
  });

  it('saves donor profile with one-time last_donation_at and hospital privacy opt-in flags via RPC', async () => {
    const mockRpc = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: 'd1', blood_group: 'O+', is_eligible: false }], error: null })
      .mockResolvedValueOnce({ data: { id: 'd1', blood_group: 'O+', last_donation_at: '2026-10-01' }, error: null })
      .mockResolvedValueOnce({ data: [{ donor_id: 'd1', blood_group: 'O+', share_name: false, share_phone: false }], error: null });

    vi.mocked(supabase.auth.getUser).mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null } as never);
    vi.mocked(supabase.rpc).mockImplementation(mockRpc as never);

    const status = await bloodService.getDonorProfile();
    expect(status?.blood_group).toBe('O+');
    expect(mockRpc).toHaveBeenCalledWith('get_my_blood_donor_status');

    await bloodService.saveDonorProfile({
      blood_group: 'O+',
      is_available: true,
      last_donation_at: '2026-10-01',
      share_name_with_hospitals: true,
      share_phone_with_hospitals: false,
    });
    expect(mockRpc).toHaveBeenCalledWith('save_my_blood_donor_profile', {
      p_blood_group: 'O+',
      p_is_available: true,
      p_last_donation_at: '2026-10-01',
      p_share_name_with_hospitals: true,
      p_share_phone_with_hospitals: false,
    });

    const eligibleList = await bloodService.hospitalEligibleDonors('hosp-1');
    expect(eligibleList).toHaveLength(1);
    expect(mockRpc).toHaveBeenCalledWith('get_hospital_eligible_donors', {
      p_hospital_id: 'hosp-1',
    });
  });
});
