import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { Skeleton, EmptyState } from '@/components/ui/KpiCard';
import { IoDownloadOutline } from 'react-icons/io5';
import { formatDateTime } from '@/lib/utils';
import { formatAuditLogsCsv, type AdminAnomalies } from '@/services/admin.service';
import type { AuditLog } from '@/types';

function getChangedKeys(oldData: Record<string, unknown> | null, newData: Record<string, unknown> | null): string[] {
  const keys = new Set<string>([
    ...Object.keys(oldData ?? {}),
    ...Object.keys(newData ?? {}),
  ]);
  return Array.from(keys).filter((key) => {
    const oldVal = oldData ? oldData[key] : undefined;
    const newVal = newData ? newData[key] : undefined;
    return JSON.stringify(oldVal) !== JSON.stringify(newVal);
  });
}

function getAuditBadgeTone(action: string): 'danger' | 'warning' | 'info' | 'success' {
  const upper = action.toUpperCase();
  if (upper.includes('DELETE') || upper.includes('REJECT') || upper.includes('ERASURE')) return 'danger';
  if (upper.includes('UPDATE') || upper.includes('TIMED_OUT') || upper.includes('ROLE')) return 'warning';
  if (upper.includes('APPROVED') || upper.includes('VERIFIED')) return 'success';
  return 'info';
}

export function AdminAuditTab({
  audit,
  isLoading,
  offset,
  onOffsetChange,
  anomalies,
}: {
  audit: AuditLog[];
  isLoading: boolean;
  offset: number;
  onOffsetChange: (nextOffset: number) => void;
  anomalies?: AdminAnomalies;
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [actionFilter, setActionFilter] = useState('ALL');
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});

  const availableActions = useMemo(() => {
    const actions = new Set<string>(audit.map((a) => a.action));
    return Array.from(actions).sort();
  }, [audit]);

  const filteredAudit = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return audit.filter((entry) => {
      if (actionFilter !== 'ALL' && entry.action !== actionFilter) return false;
      if (!q) return true;
      return [
        entry.action,
        entry.table_name,
        entry.record_id,
        entry.actor_id,
        entry.old_data ? JSON.stringify(entry.old_data) : '',
        entry.new_data ? JSON.stringify(entry.new_data) : '',
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(q));
    });
  }, [audit, searchTerm, actionFilter]);

  const handleExportCsv = () => {
    if (filteredAudit.length === 0) return;
    const csv = formatAuditLogsCsv(filteredAudit);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `medsphere-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mt-6 space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500">AI rate-limit hits (≥25/hr)</p>
          <p className="mt-1 text-2xl font-semibold">{anomalies?.ai_rate_limit_hits ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500">SOS emergencies (last hour)</p>
          <p className="mt-1 text-2xl font-semibold">{anomalies?.sos_last_hour ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500">GDPR erasure requests (30d)</p>
          <p className="mt-1 text-2xl font-semibold">{anomalies?.pending_erasure_requests ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-slate-500">Hospitals on ER diversion</p>
          <p className="mt-1 text-2xl font-semibold">{anomalies?.er_diversion_hospitals ?? 0}</p>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Audit trail"
          subtitle="Immutable record of sensitive operations with JSON diff inspection and RFC-4180 CSV export"
          action={
            <Button
              size="sm"
              variant="secondary"
              disabled={filteredAudit.length === 0}
              onClick={handleExportCsv}
            >
              <IoDownloadOutline className="h-4 w-4" />
              Export CSV
            </Button>
          }
        />

        <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-end dark:border-white/5">
          <div className="flex-1">
            <Input
              label="Search audit events"
              placeholder="Filter by action, table, record ID, actor ID, or payload..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <div className="sm:w-64">
            <Select
              label="Action filter"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
            >
              <option value="ALL">All actions</option>
              {availableActions.map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {isLoading ? (
          <div className="p-5">
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <ul className="max-h-[34rem] divide-y divide-slate-100 overflow-y-auto text-xs dark:divide-white/5">
            {filteredAudit.map((entry) => {
              const isExpanded = !!expandedIds[entry.id];
              const changedKeys = getChangedKeys(entry.old_data, entry.new_data);
              return (
                <li key={entry.id} className="space-y-2 px-5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-400">{formatDateTime(entry.created_at)}</span>
                      <Badge tone={getAuditBadgeTone(entry.action)}>{entry.action}</Badge>
                      <span className="font-semibold text-slate-800 dark:text-slate-100">{entry.table_name}</span>
                      <span className="text-slate-400">#{entry.record_id?.slice(0, 8) ?? '—'}</span>
                      {entry.actor_id && (
                        <span className="text-slate-400">by {entry.actor_id.slice(0, 8)}</span>
                      )}
                    </div>
                    {(entry.old_data || entry.new_data) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setExpandedIds((prev) => ({ ...prev, [entry.id]: !isExpanded }))
                        }
                      >
                        {isExpanded ? 'Hide diff' : 'JSON diff'}
                      </Button>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-white/10 dark:bg-slate-900/50">
                      {changedKeys.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-sans text-[11px] font-medium text-slate-500">Changed keys:</span>
                          {changedKeys.map((k) => (
                            <Badge key={k} tone="info">
                              {k}
                            </Badge>
                          ))}
                        </div>
                      )}
                      <div className="grid gap-3 md:grid-cols-2">
                        <div>
                          <p className="mb-1 font-sans text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            Previous state (old_data)
                          </p>
                          <pre className="max-h-48 overflow-auto rounded-lg bg-white p-2.5 font-mono text-[11px] text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                            {entry.old_data ? JSON.stringify(entry.old_data, null, 2) : 'null'}
                          </pre>
                        </div>
                        <div>
                          <p className="mb-1 font-sans text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            New state (new_data)
                          </p>
                          <pre className="max-h-48 overflow-auto rounded-lg bg-white p-2.5 font-mono text-[11px] text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                            {entry.new_data ? JSON.stringify(entry.new_data, null, 2) : 'null'}
                          </pre>
                        </div>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
            {filteredAudit.length === 0 && (
              <li className="p-5 font-sans">
                <EmptyState title="No audit events match your filter" />
              </li>
            )}
          </ul>
        )}

        <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-xs text-slate-500 dark:border-white/5">
          <span>
            Showing {filteredAudit.length} events (offset {offset})
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={offset === 0}
              onClick={() => onOffsetChange(Math.max(0, offset - 50))}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={audit.length < 50}
              onClick={() => onOffsetChange(offset + 50)}
            >
              Next
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
