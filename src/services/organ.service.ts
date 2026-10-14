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
    const rows = await unwrap<any[]>(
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

  registerRecipient: async (input: RegisterRecipientInput): Promise<OrganRecipient> => {
    const uid = (await supabase.auth.getUser()).data.user?.id;
    return unwrap(supabase.from('organ_recipients').insert({ ...input, profile_id: uid }).select().single());
  },

  /** Coordinator-only: invokes the SQL matching engine (assistive scoring). */
  runMatching: (donorId: string) =>
    unwrap<number>(supabase.rpc('run_organ_matching', { p_donor: donorId })),

  listMatches: async (status?: string): Promise<OrganMatch[]> => {
    let q = supabase.from('organ_matches')
      .select(`*, organ_donors(profiles(full_name)), organ_recipients(priority_score, profiles(full_name))`)
      .order('compatibility_score', { ascending: false }).limit(100);
    if (status) q = q.eq('status', status);
    const rows = await unwrap<any[]>(q);
    return rows.map((r) => ({
      ...r,
      donor_name: r.organ_donors?.profiles?.full_name,
      recipient_name: r.organ_recipients?.profiles?.full_name,
      recipient_priority: r.organ_recipients?.priority_score,
      organ_donors: undefined, organ_recipients: undefined,
    }));
  },

  /** Human review decision — the engine never auto-accepts. */
  review: (matchId: string, approve: boolean, notes: string) =>
    unwrap(supabase.rpc('review_organ_match', {
      p_match_id: matchId,
      p_approve: approve,
      p_notes: notes,
    })),

  listTransplantSchedules: async (): Promise<TransplantSchedule[]> => {
    const rows = await unwrap<any[]>(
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
