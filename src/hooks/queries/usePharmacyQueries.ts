import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import type { PrescriptionSubstitution } from '@/types';

export interface PharmacyPrescriptionItem {
  id: string;
  medicine_id?: string;
  medicine?: {
    name: string;
    generic_name?: string | null;
    atc_code?: string | null;
    is_controlled?: boolean;
  };
  dosage: string;
  frequency: string;
  duration_days: number;
  stocked_qty?: number;
  unit_price?: number;
  batch_no?: string | null;
  expires_at?: string | null;
}

export interface PharmacyPrescription {
  id: string;
  created_at: string;
  updated_at: string;
  status: string;
  share_id: string;
  share_status: 'shared' | 'accepted' | 'ready' | 'fulfilled';
  share_updated_at: string;
  delivery_requested?: boolean;
  fulfillment_notes?: string | null;
  is_partial?: boolean;
  dispensed_total?: number;
  receipt_code?: string | null;
  verification_code?: string | null;
  patient_name?: string | null;
  patient_dhi_suffix?: string | null;
  delivery_phone?: string | null;
  delivery_address?: string | null;
  patient_allergies?: string[];
  doctor?: { specialty: string };
  items?: PharmacyPrescriptionItem[];
}

export interface PharmacyInventoryItem {
  pharmacy_id: string;
  medicine_id: string;
  quantity: number;
  price: number;
  batch_no?: string | null;
  expires_at?: string | null;
  updated_at: string;
  medicine?: {
    id: string;
    name: string;
    generic_name?: string | null;
    form?: string | null;
    strength?: string | null;
    is_controlled?: boolean;
  } | null;
}

export interface PharmacySubstitutionView extends PrescriptionSubstitution {
  suggested_medicine?: { name?: string | null; generic_name?: string | null } | null;
}

interface IncomingRpcItem {
  id: string;
  medicine_id?: string;
  medicine_name?: string | null;
  generic_name?: string | null;
  atc_code?: string | null;
  is_controlled?: boolean;
  dosage: string;
  frequency: string;
  duration_days: number;
  stocked_qty?: number;
  unit_price?: number;
  batch_no?: string | null;
  expires_at?: string | null;
}

interface IncomingRpcRow {
  share_id: string;
  prescription_id: string;
  created_at: string;
  updated_at: string;
  rx_status: string;
  share_status: 'shared' | 'accepted' | 'ready' | 'fulfilled';
  share_updated_at: string;
  delivery_requested?: boolean;
  fulfillment_notes?: string | null;
  is_partial?: boolean;
  dispensed_total?: number | string;
  receipt_code?: string | null;
  verification_code?: string | null;
  doctor_specialty?: string | null;
  patient_name?: string | null;
  patient_dhi_suffix?: string | null;
  delivery_phone?: string | null;
  delivery_address?: string | null;
  patient_allergies?: string[] | null;
  items?: IncomingRpcItem[] | null;
}

export function usePharmacyPrescriptions(pharmacyId?: string) {
  return useQuery({
    queryKey: ['pharmacy-prescriptions', pharmacyId],
    queryFn: async (): Promise<PharmacyPrescription[]> => {
      if (!pharmacyId) return [];

      try {
        const rpcRes = await supabase.rpc('get_pharmacy_incoming_prescriptions', {
          p_pharmacy_id: pharmacyId,
        });
        if (!rpcRes.error && Array.isArray(rpcRes.data)) {
          return (rpcRes.data as IncomingRpcRow[]).map((row) => ({
            id: row.prescription_id,
            created_at: row.created_at,
            updated_at: row.updated_at,
            status: row.rx_status,
            share_id: row.share_id,
            share_status: row.share_status,
            share_updated_at: row.share_updated_at,
            delivery_requested: row.delivery_requested,
            fulfillment_notes: row.fulfillment_notes,
            is_partial: row.is_partial,
            dispensed_total: row.dispensed_total != null ? Number(row.dispensed_total) : undefined,
            receipt_code: row.receipt_code,
            verification_code: row.verification_code ?? null,
            patient_name: row.patient_name ?? null,
            patient_dhi_suffix: row.patient_dhi_suffix ?? null,
            delivery_phone: row.delivery_phone ?? null,
            delivery_address: row.delivery_address ?? null,
            patient_allergies: Array.isArray(row.patient_allergies) ? row.patient_allergies : [],
            doctor: row.doctor_specialty ? { specialty: row.doctor_specialty } : undefined,
            items: Array.isArray(row.items)
              ? row.items.map((item) => ({
                  id: item.id,
                  medicine_id: item.medicine_id,
                  dosage: item.dosage,
                  frequency: item.frequency,
                  duration_days: item.duration_days,
                  stocked_qty: item.stocked_qty,
                  unit_price: item.unit_price != null ? Number(item.unit_price) : undefined,
                  batch_no: item.batch_no ?? null,
                  expires_at: item.expires_at ?? null,
                  medicine: item.medicine_name
                    ? {
                        name: item.medicine_name,
                        generic_name: item.generic_name ?? null,
                        atc_code: item.atc_code ?? null,
                        is_controlled: Boolean(item.is_controlled),
                      }
                    : undefined,
                }))
              : [],
          }));
        }
      } catch {
        // Fall through to legacy share projection in restricted/mocked test environments.
      }

      const shares = await unwrap<Array<{
        id: string;
        prescription_id: string;
        status: 'shared' | 'accepted' | 'ready' | 'fulfilled';
        delivery_requested?: boolean;
        fulfillment_notes?: string | null;
        updated_at: string;
      }>>(
        supabase.from('prescription_pharmacy_shares')
          .select('id, prescription_id, status, delivery_requested, fulfillment_notes, updated_at')
          .eq('pharmacy_id', pharmacyId)
          .in('status', ['shared', 'accepted', 'ready', 'fulfilled'])
          .order('updated_at', { ascending: false })
          .limit(100)
      );

      const ids = Array.from(new Set(shares.map((share) => share.prescription_id)));
      if (ids.length === 0) return [];

      const { data: rawPrescriptions, error: rxError } = await supabase
        .from('prescriptions')
        .select(`
            id, created_at, updated_at, status,
            doctor:doctor_id(specialty),
            items:prescription_items(
              id, dosage, frequency, duration_days,
              medicine:medicine_id(name)
            )
          `)
        .in('id', ids)
        .order('created_at', { ascending: false });

      if (rxError) throw rxError;

      type RawDoctorRel = { specialty?: string | null } | Array<{ specialty?: string | null }> | null;
      type RawMedRel = { name?: string | null } | Array<{ name?: string | null }> | null;
      type RawRxRow = {
        id: string;
        created_at: string;
        updated_at: string;
        status: string;
        doctor?: RawDoctorRel;
        items?: Array<{
          id: string;
          dosage: string;
          frequency: string;
          duration_days: number;
          medicine?: RawMedRel;
        }>;
      };

      const prescriptions = ((rawPrescriptions ?? []) as unknown as RawRxRow[]).map((rx) => {
        const doc = Array.isArray(rx.doctor) ? rx.doctor[0] : rx.doctor;
        return {
          id: rx.id,
          created_at: rx.created_at,
          updated_at: rx.updated_at,
          status: rx.status,
          doctor: doc?.specialty ? { specialty: doc.specialty } : undefined,
          items: (rx.items ?? []).map((item) => {
            const med = Array.isArray(item.medicine) ? item.medicine[0] : item.medicine;
            return {
              id: item.id,
              dosage: item.dosage,
              frequency: item.frequency,
              duration_days: item.duration_days,
              medicine: med?.name ? { name: med.name } : undefined,
            };
          }),
        };
      });

      const byId = new Map(prescriptions.map((prescription) => [prescription.id, prescription]));
      return shares
        .map((share): PharmacyPrescription | null => {
          const prescription = byId.get(share.prescription_id);
          if (!prescription) return null;
          return {
            ...prescription,
            share_id: share.id,
            share_status: share.status,
            delivery_requested: share.delivery_requested,
            fulfillment_notes: share.fulfillment_notes,
            share_updated_at: share.updated_at,
          };
        })
        .filter((value): value is PharmacyPrescription => value !== null);
    },
    enabled: !!pharmacyId,
  });
}

export function useFulfillPrescription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ shareId, partial = false, notes }: { shareId: string; partial?: boolean; notes?: string }) =>
      unwrap(supabase.rpc('fulfill_prescription_share', {
        p_share_id: shareId,
        p_partial: partial,
        p_notes: notes?.trim() || null,
      })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['pharmacy-prescriptions'] });
      void qc.invalidateQueries({ queryKey: ['pharmacy-inventory'] });
    },
  });
}

export function useUpdatePrescriptionShareStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ shareId, status, notes }: { shareId: string; status: 'accepted' | 'ready'; notes?: string }) =>
      unwrap(supabase.rpc('update_prescription_share_stage', {
        p_share_id: shareId,
        p_status: status,
        p_notes: notes?.trim() || null,
      })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['pharmacy-prescriptions'] });
    },
  });
}

export function usePharmacyInventory(pharmacyId?: string) {
  return useQuery({
    queryKey: ['pharmacy-inventory', pharmacyId],
    queryFn: async (): Promise<PharmacyInventoryItem[]> => {
      if (!pharmacyId) return [];
      const rows = await unwrap<Array<{
        pharmacy_id: string;
        medicine_id: string;
        quantity: number;
        price: number;
        batch_no?: string | null;
        expires_at?: string | null;
        updated_at: string;
        medicine: PharmacyInventoryItem['medicine'] | Array<PharmacyInventoryItem['medicine']> | null;
      }>>(
        supabase.from('pharmacy_inventory')
          .select('pharmacy_id, medicine_id, quantity, price, batch_no, expires_at, updated_at, medicine:medicine_id(id, name, generic_name, form, strength, is_controlled)')
          .eq('pharmacy_id', pharmacyId)
          .order('updated_at', { ascending: false })
          .limit(200),
      );
      return rows.map((row) => ({
        ...row,
        medicine: Array.isArray(row.medicine) ? (row.medicine[0] ?? null) : row.medicine,
      }));
    },
    enabled: !!pharmacyId,
  });
}

export function useSearchMedicinesCatalog(query: string) {
  return useQuery({
    queryKey: ['medicines-catalog', query],
    queryFn: () =>
      unwrap<Array<{ id: string; name: string; generic_name: string | null; form: string | null; strength: string | null }>>(
        supabase.from('medicines')
          .select('id, name, generic_name, form, strength')
          .ilike('name', `%${query.trim()}%`)
          .limit(25),
      ),
    enabled: query.trim().length >= 2,
  });
}

export function useSetPharmacyInventory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ pharmacyId, medicineId, quantity, price, batchNo, expiresAt }: {
      pharmacyId: string;
      medicineId: string;
      quantity: number;
      price: number;
      batchNo?: string | null;
      expiresAt?: string | null;
    }) =>
      unwrap(supabase.rpc('set_pharmacy_inventory', {
        p_pharmacy_id: pharmacyId,
        p_medicine_id: medicineId,
        p_quantity: quantity,
        p_price: price,
        p_batch_no: batchNo?.trim() || null,
        p_expires_at: expiresAt || null,
      })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['pharmacy-inventory'] });
      void qc.invalidateQueries({ queryKey: ['pharmacy-prescriptions'] });
    },
  });
}

export function usePharmacySubstitutions(pharmacyId?: string) {
  return useQuery({
    queryKey: ['pharmacy-substitutions', pharmacyId],
    queryFn: async (): Promise<PharmacySubstitutionView[]> => {
      if (!pharmacyId) return [];
      const rows = await unwrap<Array<PharmacySubstitutionView & {
        suggested_medicine?: PharmacySubstitutionView['suggested_medicine'] | Array<PharmacySubstitutionView['suggested_medicine']>;
      }>>(
        supabase
          .from('prescription_substitutions')
          .select('*, suggested_medicine:suggested_medicine_id(name, generic_name)')
          .eq('pharmacy_id', pharmacyId)
          .order('created_at', { ascending: false })
          .limit(50),
      );
      return rows.map((row) => ({
        ...row,
        suggested_medicine: Array.isArray(row.suggested_medicine)
          ? (row.suggested_medicine[0] ?? null)
          : row.suggested_medicine,
      }));
    },
    enabled: !!pharmacyId,
  });
}

export function useRequestPrescriptionSubstitution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      shareId,
      itemId,
      suggestedMedicineId,
      reason,
    }: {
      shareId: string;
      itemId: string;
      suggestedMedicineId: string;
      reason: string;
    }) =>
      unwrap<PrescriptionSubstitution>(
        supabase.rpc('request_prescription_substitution', {
          p_share_id: shareId,
          p_item_id: itemId,
          p_suggested_medicine_id: suggestedMedicineId,
          p_reason: reason.trim(),
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['pharmacy-substitutions'] });
      void qc.invalidateQueries({ queryKey: ['pharmacy-prescriptions'] });
    },
  });
}
