import { useState, type FormEvent } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { EmptyState, Skeleton } from '@/components/ui/KpiCard';
import { IoShieldCheckmarkOutline, IoTrashOutline, IoAddOutline } from 'react-icons/io5';
import { useAddVaccination, useDeleteVaccination, useMyVaccinations } from '@/hooks/queries/useEhrQueries';
import { useI18n } from '@/lib/i18n';

function getBoosterTone(nextDueAt: string | null): { tone: 'danger' | 'warning'; label: string } | null {
  if (!nextDueAt) return null;
  const today = new Date().toISOString().slice(0, 10);
  if (nextDueAt < today) return { tone: 'danger', label: `Overdue: ${nextDueAt}` };
  return { tone: 'warning', label: `Next due: ${nextDueAt}` };
}

export function VaccinationPanel() {
  const { t } = useI18n();
  const { data: vaccinations, isLoading } = useMyVaccinations();
  const addVaccination = useAddVaccination();
  const deleteVaccination = useDeleteVaccination();
  const [open, setOpen] = useState(false);
  const [vaccineName, setVaccineName] = useState('');
  const [doseNo, setDoseNo] = useState('1');
  const [administeredAt, setAdministeredAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [administeredBy, setAdministeredBy] = useState('');
  const [batchNo, setBatchNo] = useState('');
  const [nextDueAt, setNextDueAt] = useState('');

  const handleAdd = (e: FormEvent) => {
    e.preventDefault();
    if (!vaccineName.trim() || !administeredAt) return;
    addVaccination.mutate(
      {
        vaccine_name: vaccineName.trim(),
        dose_no: Math.max(1, Number.parseInt(doseNo, 10) || 1),
        administered_at: administeredAt,
        administered_by: administeredBy || null,
        batch_no: batchNo || null,
        next_due_at: nextDueAt || null,
      },
      {
        onSuccess: () => {
          setOpen(false);
          setVaccineName('');
          setDoseNo('1');
          setAdministeredBy('');
          setBatchNo('');
          setNextDueAt('');
        },
      },
    );
  };

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-white/5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400">
            <IoShieldCheckmarkOutline className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">{t('records.immunizationTitle')}</h2>
            <p className="text-xs text-slate-500">Digital immunization history and next booster reminders</p>
          </div>
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={() => setOpen((v) => !v)}>
          <IoAddOutline className="h-4 w-4" /> Add Vaccine
        </Button>
      </div>

      {open && (
        <form onSubmit={handleAdd} className="mt-4 grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-3 dark:border-white/10">
          <Input label="Vaccine name" required value={vaccineName} onChange={(e) => setVaccineName(e.target.value)} placeholder="e.g. Hepatitis B, Influenza" />
          <Input label="Dose number" type="number" min={1} value={doseNo} onChange={(e) => setDoseNo(e.target.value)} />
          <Input label="Administered date" type="date" required value={administeredAt} onChange={(e) => setAdministeredAt(e.target.value)} />
          <Input label="Provider / clinic" value={administeredBy} onChange={(e) => setAdministeredBy(e.target.value)} placeholder="Optional" />
          <Input label="Lot / batch number" value={batchNo} onChange={(e) => setBatchNo(e.target.value)} placeholder="Optional" />
          <Input label="Next dose due" type="date" value={nextDueAt} onChange={(e) => setNextDueAt(e.target.value)} />
          <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" loading={addVaccination.isPending} disabled={!vaccineName.trim()}>Save Immunization</Button>
          </div>
        </form>
      )}

      <div className="mt-4 space-y-2.5">
        {isLoading && <Skeleton className="h-14 w-full" />}
        {!isLoading && !vaccinations?.length && (
          <EmptyState title="No immunizations logged" hint="Record vaccines received to maintain an accessible lifelong immunization history." />
        )}
        {(vaccinations ?? []).map((v) => {
          const booster = getBoosterTone(v.next_due_at);
          return (
            <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm dark:border-white/10">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium text-slate-900 dark:text-white">{v.vaccine_name}</p>
                  <Badge tone="brand">Dose {v.dose_no}</Badge>
                  {booster && <Badge tone={booster.tone}>{booster.label}</Badge>}
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  Given {v.administered_at}
                  {v.administered_by ? ` · ${v.administered_by}` : ''}
                  {v.batch_no ? ` · Batch ${v.batch_no}` : ''}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Remove ${v.vaccine_name} dose ${v.dose_no}`}
                className="text-rose-600"
                disabled={deleteVaccination.isPending}
                onClick={() => deleteVaccination.mutate(v.id)}
              >
                <IoTrashOutline className="h-4 w-4" />
              </Button>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
