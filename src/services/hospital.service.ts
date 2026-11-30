import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import type { Hospital } from '@/types';

const DEFAULT_DEPARTMENTS = [
  'ER',
  'ICU',
  'Surgery',
  'Maternity',
  'General',
  'Pediatrics',
  'Cardiology',
  'Neurology',
  'Orthopedics',
];

export const hospitalService = {
  getMyHospital: (ownerId: string) =>
    unwrap<Hospital | null>(supabase.from('hospitals').select('*').eq('owner_id', ownerId).maybeSingle()),

  getHospitalsByCity: (city: string) => {
    let q = supabase.from('hospitals').select('*').eq('verification', 'verified');
    if (city) q = q.eq('city', city);
    return unwrap<Hospital[]>(q);
  },

  getCities: async () => {
    const res = await supabase.from('hospitals').select('city').eq('verification', 'verified');
    if (res.error) throw res.error;
    const cities = new Set(res.data.map((h) => h.city).filter(Boolean));
    return Array.from(cities).sort();
  },

  getDepartments: async (hospitalId?: string): Promise<string[]> => {
    try {
      const table = supabase.from('departments');
      if (!table) return [...DEFAULT_DEPARTMENTS];
      let q = table
        .select('name, hospitals!inner(verification)')
        .eq('hospitals.verification', 'verified');
      if (hospitalId) q = q.eq('hospital_id', hospitalId);
      const { data, error } = await q.order('name');
      if (error || !data) return [...DEFAULT_DEPARTMENTS];
      const names = Array.from(
        new Set(
          (data as Array<{ name?: string | null }>)
            .map((d) => d.name?.trim())
            .filter((n): n is string => Boolean(n)),
        ),
      ).sort();
      return names.length > 0 ? names : [...DEFAULT_DEPARTMENTS];
    } catch {
      return [...DEFAULT_DEPARTMENTS];
    }
  },

  setHospitalErStatus: (hospitalId: string, erDiversion: boolean, traumaLevel?: number | null) =>
    unwrap<Hospital>(
      supabase.rpc('set_hospital_er_status', {
        p_hospital_id: hospitalId,
        p_er_diversion: erDiversion,
        p_trauma_level: traumaLevel ?? null,
      }),
    ),
};
