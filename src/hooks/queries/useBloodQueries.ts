import { supabase } from '@/lib/supabase';
import { useQuery } from '@tanstack/react-query';
import { useQueryClient, useMutation } from '@tanstack/react-query';
import { bloodService, type SaveDonorProfileInput } from '@/services/blood.service';
import { useEffect } from 'react';
import { useUiStore } from '@/stores/uiStore';
export function useMyBank() {
  return useQuery({ queryKey: ['my-bank'], queryFn: bloodService.myBank });
}

export function useBloodInventory(bankId: string | undefined) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['blood-inventory', bankId],
    queryFn: () => bloodService.inventory(bankId!),
    enabled: !!bankId,
  });
  useEffect(() => {
    if (!bankId) return;
    const ch = supabase.channel(`blood:${bankId}:${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'blood_inventory', filter: `bank_id=eq.${bankId}` },
        () => qc.invalidateQueries({ queryKey: ['blood-inventory', bankId] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [bankId, qc]);
  return query;
}

export function useAllBloodInventories() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['all-blood-inventories'],
    queryFn: bloodService.allInventories,
  });
  useEffect(() => {
    const ch = supabase.channel(`all-blood-inventory:${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'blood_inventory' },
        () => qc.invalidateQueries({ queryKey: ['all-blood-inventories'] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [qc]);
  return query;
}

export function useBloodRequests(status?: string) {
  return useQuery({ queryKey: ['blood-requests', status ?? 'all'], queryFn: () => bloodService.requests(status) });
}

export function useCreateBloodRequest() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: bloodService.createRequest,
    onSuccess: () => {
      toast('success', 'Blood request broadcast');
      void qc.invalidateQueries({ queryKey: ['blood-requests'] });
    },
  });
}

export function useDonorProfile() {
  return useQuery({ queryKey: ['blood-donor-profile'], queryFn: bloodService.getDonorProfile });
}

export function useRegisterDonor() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (input: SaveDonorProfileInput) => bloodService.saveDonorProfile(input),
    onSuccess: () => {
      toast('success', 'Donor profile updated');
      void qc.invalidateQueries({ queryKey: ['blood-donor-profile'] });
      void qc.invalidateQueries({ queryKey: ['blood-broadcasts'] });
      void qc.invalidateQueries({ queryKey: ['hospital-eligible-donors'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Update failed'),
  });
}

export function useHospitalEligibleDonors(hospitalId?: string) {
  return useQuery({
    queryKey: ['hospital-eligible-donors', hospitalId],
    queryFn: () => bloodService.hospitalEligibleDonors(hospitalId!),
    enabled: !!hospitalId,
    refetchInterval: 30000,
  });
}

export function useOfferBloodDonation() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ requestId, units }: { requestId: string; units?: number }) =>
      bloodService.offerDonation(requestId, units),
    onSuccess: () => {
      toast('success', 'Donation offer sent');
      void qc.invalidateQueries({ queryKey: ['public-blood-requests'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to offer donation'),
  });
}

export function useBloodBankOffers(bankId: string | undefined) {
  return useQuery({
    queryKey: ['blood-bank-offers', bankId],
    queryFn: () => bloodService.bankOffers(bankId!),
    enabled: !!bankId,
    refetchInterval: 30000,
  });
}

export function useConfirmBloodDonation() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: ({ offerId, bankId, units }: { offerId: string; bankId: string; units?: number }) =>
      bloodService.confirmDonation(offerId, bankId, units),
    onSuccess: () => {
      toast('success', 'Donation confirmed');
      void qc.invalidateQueries({ queryKey: ['blood-bank-offers'] });
      void qc.invalidateQueries({ queryKey: ['blood-donor-profile'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to confirm donation'),
  });
}

export function usePublicBloodRequests() {
  return useQuery({
    queryKey: ['public-blood-requests'],
    queryFn: bloodService.publicRequests,
    refetchInterval: 30000,
  });
}

export function useNearbyDonors(bloodGroup: string, lat: number, lng: number) {
  return useQuery({
    queryKey: ['nearby-donors', bloodGroup, lat, lng],
    queryFn: () => bloodService.nearbyDonors(bloodGroup, lat, lng),
    enabled: !!bloodGroup,
  });
}

export function useAcceptBloodDonationOffer() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: (offerId: string) => bloodService.acceptDonationOffer(offerId),
    onSuccess: () => {
      toast('success', 'Donation offer accepted');
      void qc.invalidateQueries({ queryKey: ['blood-bank-offers'] });
      void qc.invalidateQueries({ queryKey: ['blood-requests'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to accept offer'),
  });
}

export function useBloodUnitBags(bankId?: string) {
  return useQuery({
    queryKey: ['blood-unit-bags', bankId],
    queryFn: () => bloodService.unitBags(bankId!),
    enabled: !!bankId,
    refetchInterval: 30000,
  });
}

export function useAddBloodUnitBag() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: bloodService.addUnitBag,
    onSuccess: (_, v) => {
      toast('success', 'Blood unit bag registered');
      void qc.invalidateQueries({ queryKey: ['blood-unit-bags', v.bankId] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to register blood unit bag'),
  });
}

export function useDonorDeferrals(bankId?: string) {
  return useQuery({
    queryKey: ['blood-donor-deferrals', bankId],
    queryFn: () => bloodService.donorDeferrals(bankId!),
    enabled: !!bankId,
    refetchInterval: 60000,
  });
}

export function useRecordDonorDeferral() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  return useMutation({
    mutationFn: bloodService.recordDonorDeferral,
    onSuccess: (_, v) => {
      toast('success', 'Donor deferral recorded');
      void qc.invalidateQueries({ queryKey: ['blood-donor-deferrals', v.bankId] });
      void qc.invalidateQueries({ queryKey: ['nearby-donors'] });
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to record donor deferral'),
  });
}
