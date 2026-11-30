import { supabase } from '@/lib/supabase';
import { unwrap, ApiError } from '@/lib/api';
import type {
  OrganDonor,
  OrganMatch,
  OrganRecipient,
  OrganStats,
  RegisterDonorInput,
  RegisterRecipientInput,
  TransplantSchedule,
} from '@/types';

export type OrganTransitStage =
  | 'pending'
  | 'team_dispatched'
  | 'procured'
  | 'in_transit'
  | 'arrived_or'
  | 'transplanted';

export interface OrganMatchView extends OrganMatch {
  procured_at?: string | null;
  cold_ischemia_limit_hours?: number | null;
  transit_stage?: OrganTransitStage | null;
  transit_notes?: string | null;
  donor_hla?: string[];
  recipient_hla?: string[];
  recipient_meld_score?: number | null;
  recipient_hospital_id?: string | null;
}

export interface VerifiedHospitalOption {
  id: string;
  name: string;
  city: string | null;
}

export interface RegisterRecipientExtendedInput extends RegisterRecipientInput {
  meld_score?: number | null;
}

export const organService = {
  getOrganDonorProfile: async (): Promise<OrganDonor | null> => {
    const uid = (await supabase.auth.getUser()).data.user?.id;
    if (!uid) return null;
    const { data } = await supabase.from('organ_donors').select('*').eq('profile_id', uid).maybeSingle();
    return data;
  },

  uploadConsentDocument: async (file: File): Promise<string> => {
    const user = (await supabase.auth.getUser()).data.user;
    if (!user) throw new ApiError('AUTH', 'Not signed in');
    const allowed = new Set(['application/pdf', 'image/jpeg', 'image/png']);
    if (!allowed.has(file.type)) throw new ApiError('VALIDATION', 'Consent document must be PDF, JPG, or PNG');
    if (file.size > 10 * 1024 * 1024) throw new ApiError('VALIDATION', 'Consent file must be 10 MB or smaller');

    const ext = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : 'jpg';
    const path = `${user.id}/organ-consent/${crypto.randomUUID()}.${ext}`;
    const upload = await supabase.storage.from('documents').upload(path, file, {
      contentType: file.type,
      upsert: false,
    });
    if (upload.error) throw upload.error;

    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const sha256 = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');

    const fileRow = await unwrap<{ id: string }>(
      supabase
        .from('files')
        .insert({
          owner_id: user.id,
          bucket: 'documents',
          path,
          mime: file.type,
          size_bytes: file.size,
          sha256,
          purpose: 'organ_consent',
        })
        .select('id')
        .single(),
    );
    return fileRow.id;
  },

  registerDonor: async (input: RegisterDonorInput): Promise<OrganDonor> => {
    const extendedParams: Record<string, unknown> = {
      p_blood_group: input.blood_group,
      p_organs: input.organs,
      p_hla: input.hla ?? [],
    };
    if (
      input.age !== undefined ||
      input.city !== undefined ||
      input.medical_eligibility !== undefined ||
      input.consent_file_id !== undefined
    ) {
      extendedParams.p_age = input.age ?? null;
      extendedParams.p_city = input.city ?? null;
      extendedParams.p_medical_eligibility = input.medical_eligibility ?? null;
      extendedParams.p_consent_file_id = input.consent_file_id ?? null;
    }
    return unwrap(supabase.rpc('register_organ_donor_pledge', extendedParams));
  },

  withdrawConsent: async (donorId: string): Promise<OrganDonor> =>
    unwrap(supabase.rpc('withdraw_organ_consent', { p_donor_id: donorId })),

  grantDonorConsent: async (donorId: string, fileId?: string | null, notes?: string): Promise<OrganDonor> =>
    unwrap(
      supabase.rpc('update_organ_consent', {
        p_donor_id: donorId,
        p_consent: 'granted',
        p_file_id: fileId ?? null,
        p_notes: notes ?? 'Verified by authorized organ registry coordinator.',
      }),
    ),

  listDonors: async (): Promise<OrganDonor[]> => {
    const rows = await unwrap<Array<OrganDonor & { profiles?: { full_name?: string } | null }>>(
      supabase
        .from('organ_donors')
        .select('*, profiles(full_name)')
        .eq('status', 'active')
        .order('registered_at', { ascending: false })
        .limit(100),
    );
    return rows.map((r) => ({
      ...r,
      full_name: r.profiles?.full_name,
      profiles: undefined,
    }));
  },

  registerRecipient: async (input: RegisterRecipientExtendedInput): Promise<OrganRecipient> => {
    const baseDiagnosis = input.diagnosis?.trim() || null;

    return unwrap<OrganRecipient>(
      supabase.rpc('register_organ_recipient', {
        p_blood_group: input.blood_group,
        p_organ_needed: input.organ_needed,
        p_urgency: input.urgency,
        p_hla: input.hla ?? [],
        p_age: input.age ?? null,
        p_city: input.city ?? null,
        p_diagnosis: baseDiagnosis,
        p_hospital_id: input.hospital_id ?? null,
        p_digital_health_id: input.digital_health_id ?? null,
        p_profile_id: input.profile_id ?? null,
        p_meld_score: input.meld_score ?? null,
      }),
    );
  },

  /** Coordinator-only: invokes the SQL matching engine (assistive scoring). */
  runMatching: (donorId: string) =>
    unwrap<number>(supabase.rpc('run_organ_matching', { p_donor: donorId })),

  listMatches: async (status?: string): Promise<OrganMatchView[]> => {
    let q = supabase.from('organ_matches')
      .select(`*, organ_donors(hla, profiles(full_name)), organ_recipients(priority_score, meld_score, hospital_id, hla, profiles(full_name))`)
      .order('compatibility_score', { ascending: false }).limit(100);
    if (status) q = q.eq('status', status);
    const rows = await unwrap<Array<OrganMatchView & {
      organ_donors?: { hla?: unknown; profiles?: { full_name?: string } | null } | null;
      organ_recipients?: {
        priority_score?: number;
        meld_score?: number | null;
        hospital_id?: string | null;
        hla?: unknown;
        profiles?: { full_name?: string } | null;
      } | null;
    }>>(q);
    return rows.map((r) => ({
      ...r,
      donor_name: r.organ_donors?.profiles?.full_name,
      recipient_name: r.organ_recipients?.profiles?.full_name,
      recipient_priority: r.organ_recipients?.priority_score,
      recipient_meld_score: r.organ_recipients?.meld_score ?? null,
      recipient_hospital_id: r.organ_recipients?.hospital_id ?? null,
      donor_hla: Array.isArray(r.organ_donors?.hla) ? r.organ_donors.hla.map(String) : [],
      recipient_hla: Array.isArray(r.organ_recipients?.hla) ? r.organ_recipients.hla.map(String) : [],
      organ_donors: undefined,
      organ_recipients: undefined,
    }));
  },

  listVerifiedHospitals: async (): Promise<VerifiedHospitalOption[]> => {
    const res = await supabase
      .from('hospitals')
      .select('id, name, city')
      .eq('verification', 'verified')
      .order('name', { ascending: true })
      .limit(200);
    if (res.error) throw res.error;
    return (res.data ?? []) as VerifiedHospitalOption[];
  },

  updateTransit: (input: {
    matchId: string;
    stage: OrganTransitStage;
    procuredAt?: string | null;
    notes?: string | null;
  }) =>
    unwrap<OrganMatchView>(
      supabase.rpc('update_organ_transit', {
        p_match_id: input.matchId,
        p_stage: input.stage,
        p_procured_at: input.procuredAt ?? null,
        p_notes: input.notes?.trim() || null,
      }),
    ),

  /** Human review decision — the engine never auto-accepts. */
  review: (matchId: string, approve: boolean, notes: string) =>
    unwrap(supabase.rpc('review_organ_match', {
      p_match_id: matchId,
      p_approve: approve,
      p_notes: notes,
    })),

  listTransplantSchedules: async (): Promise<TransplantSchedule[]> => {
    const rows = await unwrap<Array<TransplantSchedule & {
      hospitals?: { name?: string | null } | null;
      organ_matches?: { organ?: TransplantSchedule['organ'] } | null;
    }>>(
      supabase
        .from('transplant_schedules')
        .select('*, hospitals(name), organ_matches(organ)')
        .order('scheduled_at', { ascending: true })
        .limit(100),
    );
    return rows.map((r) => ({
      ...r,
      hospital_name: r.hospitals?.name ?? null,
      organ: r.organ_matches?.organ,
      hospitals: undefined,
      organ_matches: undefined,
    }));
  },

  createTransplantSchedule: (input: { matchId: string; hospitalId: string; scheduledAt: string }) =>
    unwrap<TransplantSchedule>(
      supabase.rpc('create_transplant_schedule', {
        p_match_id: input.matchId,
        p_hospital_id: input.hospitalId,
        p_scheduled_at: input.scheduledAt,
      }),
    ),

  updateTransplantSchedule: (input: {
    scheduleId: string;
    status: 'scheduled' | 'completed' | 'cancelled';
    outcomeNotes?: string;
  }) =>
    unwrap<TransplantSchedule>(
      supabase.rpc('update_transplant_schedule', {
        p_schedule_id: input.scheduleId,
        p_status: input.status,
        p_outcome_notes: input.outcomeNotes ?? null,
      }),
    ),

  stats: async (): Promise<OrganStats> => {
    const rpc = await supabase.rpc('get_organ_network_stats');
    if (!rpc.error && rpc.data) {
      return rpc.data as OrganStats;
    }

    const [donors, waiting, matches] = await Promise.all([
      supabase.from('organ_donors').select('id', { count: 'exact', head: true }).eq('status', 'active'),
      supabase.from('organ_recipients').select('organ_needed', { count: 'exact' }).eq('status', 'waiting'),
      supabase.from('organ_matches').select('status'),
    ]);
    const matchRows = (matches.data ?? []) as Array<{ status: string }>;
    const waitingRows = (waiting.data ?? []) as Array<{ organ_needed: OrganStats['byOrgan'][number]['organ'] }>;
    const byOrgan = Object.entries(
      waitingRows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.organ_needed]: (acc[r.organ_needed] ?? 0) + 1 }), {}),
    ).map(([organ, w]) => ({ organ: organ as OrganStats['byOrgan'][number]['organ'], waiting: w }));
    return {
      donors: donors.count ?? 0,
      waiting: waiting.count ?? 0,
      proposed: matchRows.filter((m) => m.status === 'proposed').length,
      accepted: matchRows.filter((m) => m.status === 'accepted').length,
      transplanted: matchRows.filter((m) => m.status === 'transplanted').length,
      byOrgan,
    };
  },
};
