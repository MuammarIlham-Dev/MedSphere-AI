import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import type { BloodBank, BloodInventoryRow, BloodRequest, BloodUnitBag, Urgency, BloodGroup } from '@/types';
import type { BloodDonorStatus, HospitalEligibleDonor } from '@/types/bloodNetwork';

export interface BloodDonorDeferral {
  id: string;
  bank_id: string;
  donor_dhi: string;
  deferral_type: 'temporary' | 'permanent';
  reason: string;
  eligible_after: string | null;
  created_at: string;
}

export interface BloodInventoryWithBank extends BloodInventoryRow {
  blood_banks: { name: string; city: string | null; lat: number | null; lng: number | null } | null;
}

export interface BloodBankOfferRow {
  offer_id: string;
  donor_name?: string | null;
  donor_blood_group: BloodGroup | string;
  units: number;
  request_id: string;
  status: string;
}

export interface BloodDonorMatchRow {
  id: string;
  profile_id: string;
  blood_group: BloodGroup | string;
  is_eligible: boolean;
  is_available: boolean;
  profiles?: { full_name?: string | null; city?: string | null; lat?: number | null; lng?: number | null } | null;
}

export interface SaveDonorProfileInput {
  blood_group: BloodGroup;
  is_available: boolean;
  last_donation_at?: string | null;
  share_name_with_hospitals?: boolean;
  share_phone_with_hospitals?: boolean;
}

export const bloodService = {
  myBank: async (): Promise<BloodBank | null> => {
    const uid = (await supabase.auth.getUser()).data.user?.id;
    if (!uid) return null;
    const { data } = await supabase.from('blood_banks').select('*').eq('owner_id', uid).maybeSingle();
    return data as BloodBank | null;
  },

  inventory: (bankId: string) =>
    unwrap<BloodInventoryRow[]>(supabase.from('blood_inventory').select('*').eq('bank_id', bankId)),

  allInventories: () =>
    unwrap<BloodInventoryWithBank[]>(supabase.from('blood_inventory').select('*, blood_banks(name, city, lat, lng)')),

  upsertInventory: async (rows: Array<Pick<BloodInventoryRow, 'bank_id' | 'blood_group' | 'units_available'>>) =>
    Promise.all(rows.map((row) =>
      unwrap<BloodInventoryRow>(supabase.rpc('set_blood_inventory', {
        p_bank_id: row.bank_id,
        p_blood_group: row.blood_group,
        p_units_available: row.units_available,
      })),
    )),

  publicRequests: () =>
    unwrap<BloodRequest[]>(supabase.rpc('get_public_blood_requests')),

  requests: (status?: string) => {
    let q = supabase.from('blood_requests').select('*').order('created_at', { ascending: false }).limit(100);
    if (status) q = q.eq('status', status);
    return unwrap<BloodRequest[]>(q);
  },

  createRequest: (input: { patient_name: string; blood_group: BloodGroup; units: number; urgency: Urgency; needed_by?: string; notes?: string }) =>
    unwrap<BloodRequest>(
      supabase.rpc('create_blood_bank_request', {
        p_patient_name: input.patient_name,
        p_blood_group: input.blood_group,
        p_units: input.units,
        p_urgency: input.urgency,
        p_needed_by: input.needed_by ?? null,
        p_notes: input.notes ?? null,
      }),
    ),

  nearbyBanks: (city: string) =>
    unwrap<BloodBank[]>(supabase.from('blood_banks').select('*').eq('city', city).eq('verification', 'verified')),

  getDonorProfile: async (): Promise<BloodDonorStatus | null> => {
    const uid = (await supabase.auth.getUser()).data.user?.id;
    if (!uid) throw new Error('Not authenticated');
    const rows = await unwrap<BloodDonorStatus[]>(supabase.rpc('get_my_blood_donor_status'));
    return rows?.[0] ?? null;
  },

  registerAsDonor: async (input: { blood_group: BloodGroup; is_available: boolean }) => {
    const uid = (await supabase.auth.getUser()).data.user?.id;
    if (!uid) throw new Error('Not authenticated');
    return unwrap(supabase.from('blood_donors').upsert({
      profile_id: uid,
      blood_group: input.blood_group,
      is_available: input.is_available,
    }, { onConflict: 'profile_id' }).select().single());
  },

  saveDonorProfile: (input: SaveDonorProfileInput) =>
    unwrap<BloodDonorStatus>(
      supabase.rpc('save_my_blood_donor_profile', {
        p_blood_group: input.blood_group,
        p_is_available: input.is_available,
        p_last_donation_at: input.last_donation_at || null,
        p_share_name_with_hospitals: Boolean(input.share_name_with_hospitals),
        p_share_phone_with_hospitals: Boolean(input.share_phone_with_hospitals),
      }),
    ),

  refreshEligibility: () =>
    unwrap<BloodDonorStatus>(supabase.rpc('refresh_my_blood_donor_eligibility')),

  hospitalEligibleDonors: (hospitalId: string) =>
    unwrap<HospitalEligibleDonor[]>(
      supabase.rpc('get_hospital_eligible_donors', { p_hospital_id: hospitalId }),
    ),

  offerDonation: (requestId: string, units = 1) =>
    unwrap(supabase.rpc('offer_blood_donation', { p_request_id: requestId, p_units: units })),

  acceptDonationOffer: (offerId: string) =>
    unwrap(supabase.rpc('accept_blood_donation_offer', { p_offer_id: offerId })),

  confirmDonation: (offerId: string, bankId: string, units = 1) =>
    unwrap(supabase.rpc('confirm_blood_donation', {
      p_offer_id: offerId,
      p_bank_id: bankId,
      p_units: units,
    })),

  bankOffers: (bankId: string) =>
    unwrap<BloodBankOfferRow[]>(supabase.rpc('get_blood_bank_offers', { p_bank_id: bankId })),

  nearbyDonors: (bloodGroup: string, _lat?: number, _lng?: number) => {
    return unwrap<BloodDonorMatchRow[]>(supabase.from('blood_donors')
      .select('*, profiles(full_name, city, lat, lng)')
      .eq('blood_group', bloodGroup)
      .eq('is_eligible', true)
      .limit(50));
  },

  unitBags: (bankId: string) =>
    unwrap<BloodUnitBag[]>(
      supabase
        .from('blood_unit_bags')
        .select('*')
        .eq('bank_id', bankId)
        .order('expires_at', { ascending: true })
        .limit(100),
    ),

  addUnitBag: (input: {
    bankId: string;
    bagCode: string;
    bloodGroup: BloodGroup;
    componentType: BloodUnitBag['component_type'];
    expiresAt: string;
    ttiStatus?: BloodUnitBag['tti_status'];
    crossmatchPatientDhi?: string | null;
  }) =>
    unwrap<BloodUnitBag>(
      supabase.rpc('add_blood_unit_bag', {
        p_bank_id: input.bankId,
        p_bag_code: input.bagCode.trim(),
        p_blood_group: input.bloodGroup,
        p_component_type: input.componentType,
        p_expires_at: input.expiresAt,
        p_tti_status: input.ttiStatus ?? 'cleared',
        p_crossmatch_patient_dhi: input.crossmatchPatientDhi?.trim() || null,
      }),
    ),

  donorDeferrals: (bankId: string) =>
    unwrap<BloodDonorDeferral[]>(
      supabase
        .from('blood_donor_deferrals')
        .select('*')
        .eq('bank_id', bankId)
        .order('created_at', { ascending: false })
        .limit(50),
    ),

  recordDonorDeferral: (input: {
    bankId: string;
    donorDhi: string;
    deferralType: 'temporary' | 'permanent';
    reason: string;
    eligibleAfter?: string | null;
  }) =>
    unwrap<BloodDonorDeferral>(
      supabase.rpc('record_donor_deferral', {
        p_bank_id: input.bankId,
        p_donor_dhi: input.donorDhi.trim(),
        p_deferral_type: input.deferralType,
        p_reason: input.reason.trim(),
        p_eligible_after: input.deferralType === 'temporary' ? (input.eligibleAfter || null) : null,
      }),
    ),
};
