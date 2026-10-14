import { KpiCard, Skeleton, PageHeader } from '@/components/ui/KpiCard';
import { PageTransition } from '@/components/transitions/PageTransition';
import { ChartCard } from '@/components/charts/ChartCard';
import { IoPeopleOutline, IoBusinessOutline, IoMedkitOutline, IoWaterOutline, IoBodyOutline, IoCalendarOutline } from 'react-icons/io5';
import { useGovOverview } from '@/hooks/queries/useAdminQueries';
import { BLOOD_GROUPS } from '@/types';
import { useRef } from 'react';
import { useReveal } from '@/lib/gsap';

export default function GovDashboard() {
  const { data: o, isLoading } = useGovOverview();
  const rootRef = useRef<HTMLDivElement>(null);
  useReveal(rootRef);

  const weeklyLabels = o?.weeklyAppointments?.length
    ? o.weeklyAppointments.map((w) => w.label)
    : ['W1', 'W2', 'W3', 'W4', 'W5', 'W6'];
  const weeklyCounts = o?.weeklyAppointments?.length
    ? o.weeklyAppointments.map((w) => w.count)
    : [0, 0, 0, 0, 0, o?.appointmentsToday ?? 0];

  const bloodGroupCounts = BLOOD_GROUPS.map((bg) => o?.bloodByGroup?.[bg] ?? 0);

  const regionLabels = o?.regionalOccupancy?.length
    ? o.regionalOccupancy.map((r) => r.city)
    : ['Dhaka', 'Chattogram', 'Khulna', 'Rajshahi', 'Sylhet', 'Barishal', 'Rangpur'];
  const regionOccupancy = o?.regionalOccupancy?.length
    ? o.regionalOccupancy.map((r) => r.occupancyPct)
    : [0, 0, 0, 0, 0, 0, 0];

  return (
    <PageTransition>
      <div ref={rootRef}>
        <PageHeader title="National public health overview"
          subtitle="Anonymized, aggregate statistics computed server-side — no personally identifiable data is exposed at this level" />
        {isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Registered citizens" value={(o?.citizens ?? 0).toLocaleString()} icon={<IoPeopleOutline className="h-5 w-5" />} />
            <KpiCard label="Verified doctors" value={(o?.doctors ?? 0).toLocaleString()} icon={<IoMedkitOutline className="h-5 w-5" />} />
            <KpiCard label="Hospitals online" value={o?.hospitals ?? 0} icon={<IoBusinessOutline className="h-5 w-5" />} />
            <KpiCard label="Appointments today" value={o?.appointmentsToday ?? 0} icon={<IoCalendarOutline className="h-5 w-5" />} />
            <KpiCard label="Active emergencies" value={o?.activeEmergencies ?? 0} delta="Live" icon={<IoMedkitOutline className="h-5 w-5" />} />
            <KpiCard label="National blood units" value={(o?.bloodUnits ?? 0).toLocaleString()} icon={<IoWaterOutline className="h-5 w-5" />} />
            <KpiCard label="Organ waiting list" value={o?.waitingRecipients ?? 0} icon={<IoBodyOutline className="h-5 w-5" />} />
            <KpiCard label="Registered organ donors" value={o?.activeDonors ?? 0} icon={<IoBodyOutline className="h-5 w-5" />} />
          </div>
        )}

        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <ChartCard title="Weekly appointment volume" subtitle="Platform-wide (last 6 weeks)" config={{
            type: 'line',
            data: {
              labels: weeklyLabels,
              datasets: [{ label: 'Appointments', data: weeklyCounts, borderColor: '#0891b2', backgroundColor: 'rgba(8,145,178,.12)', fill: true, tension: 0.4 }],
            },
          }} />
          <ChartCard title="Blood inventory by group" subtitle="Units available nationally" config={{
            type: 'bar',
            data: {
              labels: [...BLOOD_GROUPS],
              datasets: [{ label: 'Units', data: bloodGroupCounts, backgroundColor: '#dc2626', borderRadius: 8 }],
            },
          }} />
          <ChartCard title="Hospital bed occupancy by region" subtitle="Live verified hospital capacity utilization (%)" config={{
            type: 'bar',
            data: {
              labels: regionLabels,
              datasets: [{ label: 'Occupancy %', data: regionOccupancy, backgroundColor: '#0891b2', borderRadius: 8 }],
            },
            options: { scales: { y: { max: 100 } } },
          }} />
          <ChartCard title="Active donor & recipient pool" subtitle="National transfusion & transplant readiness" config={{
            type: 'bar',
            data: {
              labels: ['Active Blood Donors', 'Organ Donors', 'Waiting Recipients', 'Active Emergencies'],
              datasets: [{
                label: 'Count',
                data: [
                  o?.activeBloodDonors ?? 0,
                  o?.activeDonors ?? 0,
                  o?.waitingRecipients ?? 0,
                  o?.activeEmergencies ?? 0,
                ],
                backgroundColor: ['#16a34a', '#2563eb', '#d97706', '#dc2626'],
                borderRadius: 8,
              }],
            },
          }} />
        </div>
      </div>
    </PageTransition>
  );
}
