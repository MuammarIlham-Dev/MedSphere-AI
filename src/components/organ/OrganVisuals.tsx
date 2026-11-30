import { useEffect, useId, useState } from 'react';
import { Card, CardHeader } from '@/components/ui/Card';
import { ChartCard } from '@/components/charts/ChartCard';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Skeleton, EmptyState } from '@/components/ui/KpiCard';
import { ORGAN_TYPES, type OrganStats } from '@/types';
import { IoBodyOutline, IoCloseOutline } from 'react-icons/io5';

const ORGAN_COLORS: Record<string, string> = {
  kidney: 'rgba(14, 165, 233, 0.7)',
  liver: 'rgba(168, 85, 247, 0.7)',
  heart: 'rgba(239, 68, 68, 0.7)',
  lung: 'rgba(34, 197, 94, 0.7)',
  pancreas: 'rgba(245, 158, 11, 0.7)',
  cornea: 'rgba(6, 182, 212, 0.7)',
  bone_marrow: 'rgba(236, 72, 153, 0.7)',
};

const ORGAN_BORDERS: Record<string, string> = {
  kidney: 'rgb(14, 165, 233)',
  liver: 'rgb(168, 85, 247)',
  heart: 'rgb(239, 68, 68)',
  lung: 'rgb(34, 197, 94)',
  pancreas: 'rgb(245, 158, 11)',
  cornea: 'rgb(6, 182, 212)',
  bone_marrow: 'rgb(236, 72, 153)',
};

function supportsCanvas2d(): boolean {
  if (typeof document === 'undefined') return false;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return false;
  try {
    const canvas = document.createElement('canvas');
    return typeof canvas.getContext === 'function' && !!canvas.getContext('2d');
  } catch {
    return false;
  }
}

export function parseHlaInput(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((token) => token.trim().toUpperCase())
    .filter((token) => token.length > 0);
}

export function HlaAlleleInput({
  value,
  onChange,
  id,
  label = 'HLA alleles',
  placeholder = 'e.g. A*02:01, B*07:02, DRB1*15:01',
  helperText = 'Type HLA alleles separated by commas or press Enter to add chips.',
}: {
  value: string[];
  onChange: (next: string[]) => void;
  id?: string;
  label?: string;
  placeholder?: string;
  helperText?: string;
}) {
  const [draft, setDraft] = useState('');
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const helperId = `${inputId}-help`;

  const commitTokens = (raw: string) => {
    const incoming = parseHlaInput(raw);
    if (incoming.length === 0) return;
    const seen = new Set(value.map((a) => a.toUpperCase()));
    const merged = [...value];
    for (const allele of incoming) {
      if (!seen.has(allele)) {
        seen.add(allele);
        merged.push(allele);
      }
    }
    onChange(merged);
  };

  const handleDraftChange = (raw: string) => {
    if (raw.includes(',')) {
      const parts = raw.split(',');
      const tail = parts.pop() ?? '';
      commitTokens(parts.join(','));
      setDraft(tail);
      return;
    }
    setDraft(raw);
  };

  const handleAddClick = () => {
    if (!draft.trim()) return;
    commitTokens(draft);
    setDraft('');
  };

  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className="text-xs font-medium text-slate-600 dark:text-slate-300">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          type="text"
          value={draft}
          aria-describedby={helperId}
          placeholder={placeholder}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(e) => handleDraftChange(e.target.value)}
          onBlur={() => {
            if (draft.trim()) {
              commitTokens(draft);
              setDraft('');
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleAddClick();
            }
          }}
          className="w-full rounded-xl border border-slate-300 bg-surface px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
        />
        <Button type="button" size="sm" variant="secondary" onClick={handleAddClick} disabled={!draft.trim()}>
          Add
        </Button>
      </div>
      <p id={helperId} className="text-[11px] text-slate-500 dark:text-slate-400">
        {helperText}
      </p>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1" role="list" aria-label="Selected HLA alleles">
          {value.map((allele) => (
            <span
              key={allele}
              role="listitem"
              className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-brand-50 px-2.5 py-1 font-mono text-xs font-medium text-brand-700 dark:border-brand-800 dark:bg-brand-950/60 dark:text-brand-200"
            >
              <span>{allele}</span>
              <button
                type="button"
                aria-label={`Remove ${allele}`}
                onClick={() => onChange(value.filter((a) => a !== allele))}
                className="rounded-full p-0.5 text-brand-600 hover:bg-brand-100 dark:text-brand-300 dark:hover:bg-brand-900"
              >
                <IoCloseOutline className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

const DEFAULT_COLD_ISCHEMIA_HOURS: Record<string, number> = {
  heart: 6,
  lung: 6,
  liver: 12,
  pancreas: 18,
  kidney: 30,
  cornea: 30,
  bone_marrow: 30,
};

export function ColdIschemiaCountdown({
  organ,
  procuredAt,
  limitHours,
}: {
  organ: string;
  procuredAt?: string | null;
  limitHours?: number | null;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!procuredAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [procuredAt]);

  if (!procuredAt) return null;
  const maxHours = limitHours ?? DEFAULT_COLD_ISCHEMIA_HOURS[organ] ?? 24;
  const procuredMs = Date.parse(procuredAt);
  if (Number.isNaN(procuredMs)) return null;

  const deadlineMs = procuredMs + maxHours * 3600_000;
  const remainingMs = deadlineMs - now;
  const totalMinutes = Math.floor(Math.abs(remainingMs) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (remainingMs <= 0) {
    return (
      <Badge tone="danger">
        Cold ischemia exceeded by {hours}h {minutes}m ({maxHours}h limit)
      </Badge>
    );
  }

  const ratio = remainingMs / (maxHours * 3600_000);
  const tone = remainingMs <= 2 * 3600_000 ? 'danger' : ratio <= 0.5 ? 'warning' : 'success';

  return (
    <Badge tone={tone}>
      Cold ischemia: {hours}h {minutes}m left ({maxHours}h limit)
    </Badge>
  );
}

export function OrganWaitlistChart({ stats }: { stats: OrganStats | undefined }) {
  if (!stats) return <Card data-reveal><div className="p-5"><Skeleton className="h-64 w-full" /></div></Card>;

  const organs = stats.byOrgan.length > 0
    ? stats.byOrgan
    : ORGAN_TYPES.map((o) => ({ organ: o, waiting: 0 }));

  const subtitle = `${stats.waiting.toString()} recipients across ${(organs.filter((o) => o.waiting > 0).length).toString()} organ types`;

  if (!supportsCanvas2d()) {
    return (
      <Card data-reveal>
        <CardHeader title="Waiting list by organ" subtitle={subtitle} />
        <ul className="grid grid-cols-2 gap-2 p-5 text-xs">
          {organs.map((o) => (
            <li key={o.organ} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-white/10">
              <span className="capitalize">{o.organ.replace('_', ' ')}</span>
              <span className="font-semibold">{o.waiting}</span>
            </li>
          ))}
        </ul>
      </Card>
    );
  }

  return (
    <ChartCard
      title="Waiting list by organ"
      subtitle={subtitle}
      height={280}
      config={{
        type: 'doughnut',
        data: {
          labels: organs.map((o) => o.organ.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())),
          datasets: [{
            data: organs.map((o) => o.waiting),
            backgroundColor: organs.map((o) => ORGAN_COLORS[o.organ] ?? 'rgba(100,116,139,0.5)'),
            borderColor: organs.map((o) => ORGAN_BORDERS[o.organ] ?? 'rgb(100,116,139)'),
            borderWidth: 2,
          }],
        },
        options: {
          cutout: '55%',
          plugins: {
            legend: { position: 'right', labels: { padding: 14, usePointStyle: true, pointStyle: 'circle' } },
          },
        } as unknown as import('chart.js').ChartOptions
      }}
    />
  );
}

export function OrganTransplantTimeline({ matches }: { matches: Array<{ id: string; organ: string; donor_name?: string; recipient_name?: string; status: string; compatibility_score: number; reviewed_at?: string | null }> }) {
  const timeline = matches
    .filter((m) => m.status === 'accepted' || m.status === 'transplanted')
    .sort((a, b) => (b.reviewed_at ?? '').localeCompare(a.reviewed_at ?? ''));

  if (timeline.length === 0) {
    return (
      <Card data-reveal>
        <CardHeader title="Transplant timeline" subtitle="Accepted & completed transplants" />
        <div className="p-5">
          <EmptyState title="No transplants yet" hint="Accepted matches will appear here as a timeline." />
        </div>
      </Card>
    );
  }

  return (
    <Card data-reveal>
      <CardHeader title="Transplant timeline" subtitle={`${timeline.length.toString()} events`} />
      <div className="max-h-80 overflow-y-auto p-5">
        <ol className="relative border-l-2 border-brand-200 dark:border-brand-800 ml-3">
          {timeline.map((m) => (
            <li key={m.id} className="mb-6 ml-6">
              <span className={`absolute -left-[9px] mt-1.5 flex h-4 w-4 items-center justify-center rounded-full ring-4 ring-white dark:ring-slate-900 ${
                m.status === 'transplanted' ? 'bg-success' : 'bg-brand-500'
              }`}>
                <IoBodyOutline className="h-2.5 w-2.5 text-white" />
              </span>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium capitalize">
                    {m.organ.replace('_', ' ')} — {m.donor_name ?? 'Donor'} → {m.recipient_name ?? 'Recipient'}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Score {m.compatibility_score}/100 · {m.reviewed_at ? new Date(m.reviewed_at).toLocaleDateString() : '—'}
                  </p>
                </div>
                <Badge tone={m.status === 'transplanted' ? 'success' : 'brand'}>{m.status}</Badge>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}

export function HlaCrossmatchPanel({
  match,
}: {
  match: {
    hla_score: number;
    blood_compatible: boolean;
    distance_km?: number | null;
    compatibility_score: number;
    organ: string;
    donor_hla?: string[];
    recipient_hla?: string[];
  };
}) {
  const donorAlleles = match.donor_hla ?? [];
  const recipientAlleles = match.recipient_hla ?? [];
  const recipientSet = new Set(recipientAlleles.map((a) => a.toUpperCase()));
  const sharedAlleles = donorAlleles.filter((a) => recipientSet.has(a.toUpperCase()));

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Recorded Crossmatch Metrics</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
        <div className="rounded-xl bg-surface-muted p-2.5 dark:bg-surface-dark-muted">
          <p className="text-[10px] text-slate-400">HLA Score</p>
          <p className="mt-0.5 text-sm font-bold text-slate-800 dark:text-slate-100">{match.hla_score}/36</p>
        </div>
        <div className="rounded-xl bg-surface-muted p-2.5 dark:bg-surface-dark-muted">
          <p className="text-[10px] text-slate-400">Compatibility</p>
          <p className="mt-0.5 text-sm font-bold text-slate-800 dark:text-slate-100">{match.compatibility_score}/100</p>
        </div>
        <div className="rounded-xl bg-surface-muted p-2.5 dark:bg-surface-dark-muted">
          <p className="text-[10px] text-slate-400">Blood</p>
          <p className={`mt-0.5 text-sm font-bold ${match.blood_compatible ? 'text-success' : 'text-danger'}`}>
            {match.blood_compatible ? 'Compatible' : 'Incompatible'}
          </p>
        </div>
        <div className="rounded-xl bg-surface-muted p-2.5 dark:bg-surface-dark-muted">
          <p className="text-[10px] text-slate-400">Distance</p>
          <p className="mt-0.5 text-sm font-bold text-slate-700 dark:text-slate-200">
            {match.distance_km != null ? `${match.distance_km.toString()} km` : 'N/A'}
          </p>
        </div>
      </div>

      {(donorAlleles.length > 0 || recipientAlleles.length > 0) && (
        <div className="space-y-1.5 text-xs">
          <p className="text-slate-500">
            <span className="font-medium text-slate-700 dark:text-slate-200">Donor HLA:</span>{' '}
            {donorAlleles.length > 0 ? donorAlleles.join(', ') : 'Not typed'}
          </p>
          <p className="text-slate-500">
            <span className="font-medium text-slate-700 dark:text-slate-200">Recipient HLA:</span>{' '}
            {recipientAlleles.length > 0 ? recipientAlleles.join(', ') : 'Not typed'}
          </p>
          <p className="text-slate-500">
            <span className="font-medium text-slate-700 dark:text-slate-200">Matched alleles:</span>{' '}
            {sharedAlleles.length > 0 ? sharedAlleles.join(', ') : 'None recorded'}
          </p>
        </div>
      )}
    </div>
  );
}
