import { useState } from 'react';
import { Droplet, HeartPulse } from 'lucide-react';
import {
  useDonorProfile,
  useRegisterDonor,
  useAllBloodInventories,
  usePublicBloodRequests,
  useOfferBloodDonation,
} from '@/hooks/queries/useBloodQueries';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/KpiCard';
import { BLOOD_COMPAT, type BloodGroup } from '@/types';
import { formatDateTime } from '@/lib/utils';
import { BloodLifeSavingFeed } from '@/components/blood/BloodLifeSavingFeed';
import { BloodDonorStatusCard } from '@/components/blood/BloodDonorStatusCard';
import { computeBloodDonorEligibility } from '@/lib/bloodEligibility';
import { useAuthStore } from '@/stores/authStore';

export default function BloodDonation() {
  const authProfile = useAuthStore((s) => s.profile);
  const { data: profile, isLoading } = useDonorProfile();
  const { mutate: register, isPending: isRegistering } = useRegisterDonor();
  const { data: inventories } = useAllBloodInventories();
  const { data: publicRequests, isLoading: publicRequestsLoading } = usePublicBloodRequests();
  const offerDonation = useOfferBloodDonation();
  const [offerUnitsByRequest, setOfferUnitsByRequest] = useState<Record<string, number>>({});
  const [offeredRequestIds, setOfferedRequestIds] = useState<string[]>([]);

  const eligibility = computeBloodDonorEligibility(profile);
  const eligible = eligibility.eligible;

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold sm:text-3xl">
          <Droplet className="h-8 w-8 text-rose-500" />
          Blood Network
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          A verified hospital demand network designed for rapid donor response.
        </p>
      </div>

      <BloodDonorStatusCard
        donor={profile}
        defaultBloodGroup={authProfile?.blood_group}
        isSaving={isRegistering}
        onSave={(input) => register(input)}
      />

      <BloodLifeSavingFeed />

      <Card>
        <CardHeader
          title="Open blood bank requests"
          subtitle="Volunteer a direct donation offer for verified open requests compatible with your blood group."
        />
        <div className="divide-y divide-slate-100 dark:divide-white/5">
          {publicRequestsLoading && (
            <div className="p-5 text-sm text-slate-500">Loading open blood requests…</div>
          )}
          {!publicRequestsLoading && !(publicRequests ?? []).length && (
            <div className="p-5 text-sm text-slate-500">No open blood bank requests right now.</div>
          )}
          {(publicRequests ?? []).map((req) => {
            const donorGroup = profile?.blood_group as BloodGroup | undefined;
            const compatible = donorGroup ? BLOOD_COMPAT[donorGroup]?.includes(req.blood_group) : false;
            const canOffer = Boolean(profile && eligible && profile.is_available && compatible);
            const alreadyOffered = offeredRequestIds.includes(req.id);
            const selectedUnits = Math.min(
              Math.max(1, offerUnitsByRequest[req.id] ?? 1),
              Math.max(1, req.units),
            );

            return (
              <div
                key={req.id}
                className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      tone={
                        req.urgency === 'critical'
                          ? 'danger'
                          : req.urgency === 'high'
                            ? 'warning'
                            : 'info'
                      }
                    >
                      {req.urgency}
                    </Badge>
                    <span className="font-bold text-slate-900 dark:text-white">{req.blood_group}</span>
                    <span className="text-sm text-slate-500">{req.units} unit(s) needed</span>
                    {donorGroup && (
                      <Badge tone={compatible ? 'success' : 'neutral'}>
                        {compatible ? 'Compatible with you' : 'Incompatible group'}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {req.needed_by ? `Needed by ${formatDateTime(req.needed_by)}` : 'Standard fulfillment window'}
                    {req.status === 'partially_fulfilled' ? ' · Partially fulfilled' : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                    <span>Units</span>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, req.units)}
                      value={selectedUnits}
                      disabled={!canOffer || alreadyOffered}
                      onChange={(e) =>
                        setOfferUnitsByRequest((prev) => ({
                          ...prev,
                          [req.id]: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                      className="w-16 rounded-lg border border-slate-300 bg-surface px-2 py-1 text-sm dark:border-white/10 dark:bg-surface-dark-muted"
                    />
                  </label>
                  <Button
                    size="sm"
                    variant={req.urgency === 'critical' ? 'danger' : 'primary'}
                    disabled={!canOffer || alreadyOffered}
                    loading={offerDonation.isPending}
                    onClick={() =>
                      offerDonation.mutate(
                        { requestId: req.id, units: selectedUnits },
                        {
                          onSuccess: () =>
                            setOfferedRequestIds((prev) =>
                              prev.includes(req.id) ? prev : [...prev, req.id],
                            ),
                        },
                      )
                    }
                  >
                    {alreadyOffered ? 'Offer sent' : 'Offer donation'}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Network blood inventory"
          subtitle="Verified blood-bank inventory is a separate fulfillment channel from live donor broadcasts."
        />
        <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
          {(inventories ?? []).map((row) => (
            <div
              key={row.bank_id + row.blood_group}
              className="rounded-xl border border-slate-200 p-4 dark:border-white/10"
            >
              <p className="font-semibold">{row.blood_banks?.name ?? 'Blood bank'}</p>
              <p className="text-xs text-slate-500">{row.blood_banks?.city ?? '—'}</p>
              <div className="mt-2 flex justify-between text-sm">
                <span>{row.blood_group}</span>
                <span className="font-bold">{row.units_available} units</span>
              </div>
            </div>
          ))}
          {!inventories?.length && (
            <p className="text-sm text-slate-500">No verified inventory available.</p>
          )}
        </div>
      </Card>

      <div className="rounded-xl border border-brand-200 bg-brand-50 p-4 text-sm text-brand-800 dark:border-brand-900 dark:bg-brand-950/30 dark:text-brand-200">
        <HeartPulse className="mr-2 inline h-4 w-4" />
        Emergency responses remain subject to hospital screening. Only respond when you can safely reach the hospital within the requested window.
      </div>
    </div>
  );
}
