import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/api';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

export type FacilityKind = 'hospital' | 'laboratory' | 'pharmacy' | 'blood_bank';

const META: Record<FacilityKind, { title: string; subtitle: string; table: string; queryKey: string[] }> = {
  hospital: {
    title: 'Register your hospital facility',
    subtitle: 'Submitted hospitals start in pending verification until reviewed by a platform administrator.',
    table: 'hospitals',
    queryKey: ['my-hospital'],
  },
  laboratory: {
    title: 'Register your diagnostic laboratory',
    subtitle: 'Verified laboratories receive diagnostic orders and publish audited structured results.',
    table: 'laboratories',
    queryKey: ['laboratory-workspace'],
  },
  pharmacy: {
    title: 'Register your pharmacy branch',
    subtitle: 'Verified pharmacies receive patient-shared prescriptions and publish medicine stock availability.',
    table: 'pharmacies',
    queryKey: ['owned-pharmacy'],
  },
  blood_bank: {
    title: 'Register your blood bank',
    subtitle: 'Verified blood banks manage live blood-group stock and coordinate donor commitments.',
    table: 'blood_banks',
    queryKey: ['my-bank'],
  },
};

export function FacilityOnboardingCard({
  kind,
  existingStatus,
  facilityName,
}: {
  kind: FacilityKind;
  existingStatus?: 'pending' | 'rejected' | 'suspended' | 'verified';
  facilityName?: string;
}) {
  const profile = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const qc = useQueryClient();
  const cfg = META[kind];

  const [name, setName] = useState('');
  const [licenseNo, setLicenseNo] = useState('');
  const [city, setCity] = useState(profile?.city ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [hospitalType, setHospitalType] = useState('general');
  const [deliveryEnabled, setDeliveryEnabled] = useState(false);

  const submit = useMutation({
    mutationFn: async () => {
      if (!profile) throw new Error('Sign in required');
      if (kind === 'hospital') {
        return unwrap(supabase.from('hospitals').insert({
          owner_id: profile.id,
          name: name.trim(),
          license_no: licenseNo.trim(),
          type: hospitalType,
          city: city.trim() || null,
          phone: phone.trim() || null,
        }).select().single());
      }
      if (kind === 'laboratory') {
        return unwrap(supabase.from('laboratories').insert({
          owner_id: profile.id,
          name: name.trim(),
          license_no: licenseNo.trim(),
          city: city.trim() || null,
        }).select().single());
      }
      if (kind === 'pharmacy') {
        return unwrap(supabase.from('pharmacies').insert({
          owner_id: profile.id,
          name: name.trim(),
          license_no: licenseNo.trim(),
          city: city.trim() || null,
          delivery_enabled: deliveryEnabled,
        }).select().single());
      }
      return unwrap(supabase.from('blood_banks').insert({
        owner_id: profile.id,
        name: name.trim(),
        license_no: licenseNo.trim(),
        city: city.trim() || null,
        phone: phone.trim() || null,
      }).select().single());
    },
    onSuccess: () => {
      toast('success', 'Facility submitted for administrator verification');
      void qc.invalidateQueries({ queryKey: cfg.queryKey });
      if (kind === 'laboratory') {
        void qc.invalidateQueries({ queryKey: ['my-laboratory-status'] });
      }
    },
    onError: (e) => toast('error', e instanceof Error ? e.message : 'Unable to register facility'),
  });

  if (existingStatus && existingStatus !== 'verified') {
    return (
      <Card className="mx-auto max-w-2xl p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{facilityName ?? cfg.title}</h2>
            <p className="mt-1 text-sm text-slate-500">
              {existingStatus === 'pending'
                ? 'Your facility registration is awaiting administrator review before operational access begins.'
                : `Facility verification is currently ${existingStatus}. Contact platform administration for review.`}
            </p>
          </div>
          <Badge tone={existingStatus === 'pending' ? 'warning' : 'danger'}>{existingStatus}</Badge>
        </div>
      </Card>
    );
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !licenseNo.trim()) return;
    submit.mutate();
  };

  return (
    <Card className="mx-auto max-w-2xl">
      <CardHeader title={cfg.title} subtitle={cfg.subtitle} />
      <form onSubmit={onSubmit} className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Facility name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dhaka Central Care" />
          <Input label="Official license number" required value={licenseNo} onChange={(e) => setLicenseNo(e.target.value)} placeholder="e.g. REG-BD-1042" />
          <Input label="City" value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Dhaka" />
          {(kind === 'hospital' || kind === 'blood_bank') && (
            <Input label="Public contact phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+8801XXXXXXXXX" />
          )}
          {kind === 'hospital' && (
            <Select label="Hospital type" value={hospitalType} onChange={(e) => setHospitalType(e.target.value)}>
              <option value="general">General</option>
              <option value="specialty">Specialty</option>
              <option value="clinic">Clinic</option>
              <option value="diagnostic">Diagnostic</option>
            </Select>
          )}
        </div>
        {kind === 'pharmacy' && (
          <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input type="checkbox" checked={deliveryEnabled} onChange={(e) => setDeliveryEnabled(e.target.checked)} />
            Supports local home delivery of verified prescriptions
          </label>
        )}
        <div className="flex justify-end">
          <Button type="submit" loading={submit.isPending} disabled={!name.trim() || !licenseNo.trim()}>
            Submit for verification
          </Button>
        </div>
      </form>
    </Card>
  );
}
