import React, { useId, useMemo, useState } from 'react';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Select } from '@/components/ui/Input';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/lib/supabase';
import { useQueryClient, useMutation } from '@tanstack/react-query';
import { useUiStore } from '@/stores/uiStore';
import { useHospitalsByCity } from '@/hooks/queries/useHospitalQueries';
import {
  useMyHospitalAffiliationRequests,
  useRequestHospitalAffiliation,
} from '@/hooks/queries/useDoctorQueries';
import { formatDateTime } from '@/lib/utils';
import type { Doctor } from '@/types';

const affiliationTone = (status: string) =>
  status === 'approved' ? 'success' : status === 'declined' || status === 'revoked' ? 'danger' : 'warning';

export function DoctorProfileSettings({ doctor }: { doctor: Doctor }) {
  const [formData, setFormData] = useState({
    specialty: doctor.specialty || '',
    bio: doctor.bio || '',
    qualifications: doctor.qualifications?.join(', ') || '',
    languages: doctor.languages?.join(', ') || '',
    consultation_fee: doctor.consultation_fee || 0,
  });

  const [selectedHospitalId, setSelectedHospitalId] = useState('');
  const [affiliationNotes, setAffiliationNotes] = useState('');

  const specialtyId = useId();
  const qualificationsId = useId();
  const languagesId = useId();
  const feeId = useId();
  const bioId = useId();
  const affiliationNotesId = useId();
  const affiliationFormHeadingId = useId();

  const queryClient = useQueryClient();
  const { session } = useAuth();
  const toast = useUiStore((s) => s.toast);

  const verifiedHospitals = useHospitalsByCity('');
  const affiliationRequests = useMyHospitalAffiliationRequests(doctor.id);
  const requestAffiliation = useRequestHospitalAffiliation();

  const affiliatedHospital = useMemo(
    () => (verifiedHospitals.data ?? []).find((h) => h.id === doctor.hospital_id) ?? null,
    [verifiedHospitals.data, doctor.hospital_id],
  );

  const updateProfile = useMutation({
    mutationFn: async (data: typeof formData) => {
      const payload = {
        specialty: data.specialty,
        bio: data.bio,
        qualifications: data.qualifications.split(',').map((s: string) => s.trim()).filter(Boolean),
        languages: data.languages.split(',').map((s: string) => s.trim()).filter(Boolean),
        consultation_fee: Number(data.consultation_fee),
      };

      const { error } = await supabase
        .from('doctors')
        .update(payload)
        .eq('id', doctor.id)
        .eq('profile_id', session?.user.id);

      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['my-doctor'] });
      toast('success', 'Profile updated successfully');
    },
    onError: (err: unknown) => {
      toast('error', err instanceof Error ? err.message : 'Profile update failed');
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateProfile.mutate(formData);
  };

  const handleAffiliationSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedHospitalId) return;
    requestAffiliation.mutate(
      { hospitalId: selectedHospitalId, notes: affiliationNotes },
      {
        onSuccess: () => {
          setSelectedHospitalId('');
          setAffiliationNotes('');
        },
      },
    );
  };

  return (
    <>
      <Card className="mt-6">
        <CardHeader title="Professional Profile" subtitle="Update your public information and consultation fees" />
        <div className="p-6">
          <form onSubmit={handleSubmit} className="space-y-4 max-w-xl">
            <div>
              <label htmlFor={specialtyId} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Specialty</label>
              <input
                id={specialtyId}
                type="text"
                value={formData.specialty}
                onChange={(e) => setFormData({ ...formData, specialty: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm dark:bg-surface-dark dark:border-white/10"
                required
              />
            </div>
            <div>
              <label htmlFor={qualificationsId} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Qualifications (comma separated)</label>
              <input
                id={qualificationsId}
                type="text"
                value={formData.qualifications}
                onChange={(e) => setFormData({ ...formData, qualifications: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm dark:bg-surface-dark dark:border-white/10"
                placeholder="e.g. MBBS, MD, FRCS"
              />
            </div>
            <div>
              <label htmlFor={languagesId} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Languages (comma separated)</label>
              <input
                id={languagesId}
                type="text"
                value={formData.languages}
                onChange={(e) => setFormData({ ...formData, languages: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm dark:bg-surface-dark dark:border-white/10"
                placeholder="e.g. English, Bengali"
              />
            </div>
            <div>
              <label htmlFor={feeId} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Consultation Fee (৳)</label>
              <input
                id={feeId}
                type="number"
                min="0"
                value={formData.consultation_fee}
                onChange={(e) => setFormData({ ...formData, consultation_fee: parseInt(e.target.value, 10) || 0 })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm dark:bg-surface-dark dark:border-white/10"
              />
            </div>
            <div>
              <label htmlFor={bioId} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Professional Bio</label>
              <textarea
                id={bioId}
                value={formData.bio}
                onChange={(e) => setFormData({ ...formData, bio: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm dark:bg-surface-dark dark:border-white/10 h-24"
                placeholder="Tell patients about your expertise..."
              />
            </div>
            <p className="text-xs text-slate-500">
              Updating specialty or qualifications initiates credential re-verification. Use Hospital Affiliation Request below to join a hospital without losing verification.
            </p>
            <div className="pt-2">
              <Button type="submit" disabled={updateProfile.isPending}>
                {updateProfile.isPending ? 'Saving...' : 'Save Profile'}
              </Button>
            </div>
          </form>
        </div>
      </Card>

      <Card className="mt-6">
        <CardHeader
          title="Hospital Affiliation Request"
          subtitle="Request attending privileges at a verified hospital. Approval updates your roster affiliation while keeping your doctor verification intact."
          action={
            doctor.hospital_id ? (
              <Badge tone="success">
                Affiliated: {affiliatedHospital ? affiliatedHospital.name : doctor.hospital_id.slice(0, 8)}
              </Badge>
            ) : (
              <Badge tone="neutral">No hospital affiliation</Badge>
            )
          }
        />
        <div className="grid gap-6 p-6 lg:grid-cols-2">
          <form aria-labelledby={affiliationFormHeadingId} onSubmit={handleAffiliationSubmit} className="space-y-4">
            <h3 id={affiliationFormHeadingId} className="text-sm font-semibold text-slate-900 dark:text-white">
              Request Hospital Roster Privileges
            </h3>
            <Select
              label="Verified Hospital"
              name="hospital_id"
              value={selectedHospitalId}
              onChange={(e) => setSelectedHospitalId(e.target.value)}
              required
            >
              <option value="">Select a verified hospital</option>
              {(verifiedHospitals.data ?? []).map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}{h.city ? ` · ${h.city}` : ''} ({h.type})
                </option>
              ))}
            </Select>
            <div>
              <label htmlFor={affiliationNotesId} className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Privileging / Department Notes (optional)
              </label>
              <textarea
                id={affiliationNotesId}
                value={affiliationNotes}
                onChange={(e) => setAffiliationNotes(e.target.value)}
                rows={3}
                className="w-full rounded-xl border border-slate-300 bg-surface px-3.5 py-2.5 text-sm text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
                placeholder="e.g. Requesting inpatient rounding and ICU consultation privileges."
              />
            </div>
            <Button
              type="submit"
              loading={requestAffiliation.isPending}
              disabled={!selectedHospitalId}
            >
              Submit Affiliation Request
            </Button>
          </form>

          <div>
            <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Affiliation Request History</h3>
            <div className="space-y-2">
              {(affiliationRequests.data ?? []).map((req) => (
                <div key={req.id} className="rounded-xl border border-slate-200 p-3.5 text-sm dark:border-white/10">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900 dark:text-white">
                      {req.hospital?.name ?? `Hospital ${req.hospital_id.slice(0, 8)}`}
                      {req.hospital?.city ? ` · ${req.hospital.city}` : ''}
                    </span>
                    <Badge tone={affiliationTone(req.status)}>{req.status}</Badge>
                  </div>
                  {req.notes && <p className="mt-1 text-xs text-slate-500">{req.notes}</p>}
                  <p className="mt-1 text-xs text-slate-400">Submitted {formatDateTime(req.created_at)}</p>
                </div>
              ))}
              {(affiliationRequests.data ?? []).length === 0 && (
                <p className="text-sm text-slate-500">No hospital affiliation requests submitted yet.</p>
              )}
            </div>
          </div>
        </div>
      </Card>
    </>
  );
}
