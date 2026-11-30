import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { Skeleton, EmptyState } from '@/components/ui/KpiCard';
import { IoFlaskOutline } from 'react-icons/io5';
import { formatDateTime } from '@/lib/utils';
import {
  useAdminResearchOverview,
  useReviewResearchStudy,
  useUpsertPlatformSetting,
} from '@/hooks/queries/useAdminQueries';
import { useUiStore } from '@/stores/uiStore';
import type { AdminResearchStudy } from '@/services/admin.service';

const RESEARCH_REGIONS = [
  'national',
  'dhaka',
  'chittagong',
  'sylhet',
  'khulna',
  'rajshahi',
  'barisal',
  'rangpur',
  'mymensingh',
  'comilla',
  'gazipur',
] as const;

export function AdminResearchTab() {
  const toast = useUiStore((s) => s.toast);
  const { data: overview, isLoading } = useAdminResearchOverview();
  const reviewStudy = useReviewResearchStudy();
  const upsertSetting = useUpsertPlatformSetting();

  const [scopeByStudy, setScopeByStudy] = useState<Record<string, string>>({});
  const [auditFilter, setAuditFilter] = useState('');
  const [settingKey, setSettingKey] = useState('');
  const [settingJson, setSettingJson] = useState('{}');

  const studies = overview?.studies ?? [];
  const settings = overview?.settings ?? [];

  const filteredQueryAudits = useMemo(() => {
    const queryAudits = overview?.query_audits ?? [];
    const q = auditFilter.trim().toLowerCase();
    if (!q) return queryAudits;
    return queryAudits.filter((item) =>
      [item.researcher_name, item.requested_region, item.diagnosis_filter, item.study_id]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q)),
    );
  }, [overview?.query_audits, auditFilter]);

  const handleReviewStudy = (study: AdminResearchStudy, status: 'approved' | 'rejected') => {
    const scopeRegion = (scopeByStudy[study.id] ?? study.scope_region ?? 'national').trim() || 'national';
    reviewStudy.mutate({ studyId: study.id, status, scopeRegion });
  };

  const handleSaveSetting = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedKey = settingKey.trim();
    if (!trimmedKey) {
      toast('error', 'Setting key is required');
      return;
    }
    let parsedValue: unknown;
    try {
      parsedValue = JSON.parse(settingJson);
    } catch {
      toast('error', 'Setting value must be valid JSON (e.g. {"enabled":true}, 100, or "national")');
      return;
    }
    upsertSetting.mutate(
      { key: trimmedKey, value: parsedValue },
      {
        onSuccess: () => {
          setSettingKey('');
          setSettingJson('{}');
        },
      },
    );
  };

  return (
    <div className="mt-6 space-y-6">
      <Card>
        <CardHeader
          title="Research ethics & residency scope approvals"
          subtitle="Review study proposals, enforce k-anonymous regional scope, and authorize cohort queries"
          action={<Badge tone="info">{studies.length} studies</Badge>}
        />
        {isLoading ? (
          <div className="p-5">
            <Skeleton className="h-24 w-full" />
          </div>
        ) : studies.length === 0 ? (
          <div className="p-5">
            <EmptyState title="No research studies submitted yet" />
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {studies.map((study) => {
              const selectedScope = scopeByStudy[study.id] ?? study.scope_region ?? 'national';
              return (
                <li key={study.id} className="space-y-3 px-5 py-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <IoFlaskOutline className="h-4 w-4 text-brand-600" />
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">{study.title}</p>
                        <Badge
                          tone={
                            study.status === 'approved'
                              ? 'success'
                              : study.status === 'rejected'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {study.status}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">{study.purpose}</p>
                      <p className="text-xs text-slate-400">
                        Researcher: {study.researcher_name ?? 'Unknown'} · Submitted {formatDateTime(study.created_at)}
                      </p>
                    </div>
                    <div className="flex flex-col gap-2 sm:w-64">
                      <Select
                        label="Scope region"
                        value={selectedScope}
                        onChange={(e) =>
                          setScopeByStudy((prev) => ({ ...prev, [study.id]: e.target.value }))
                        }
                      >
                        {RESEARCH_REGIONS.map((region) => (
                          <option key={region} value={region}>
                            {region}
                          </option>
                        ))}
                      </Select>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="success"
                          className="flex-1"
                          loading={reviewStudy.isPending}
                          onClick={() => handleReviewStudy(study, 'approved')}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          className="flex-1"
                          loading={reviewStudy.isPending}
                          onClick={() => handleReviewStudy(study, 'rejected')}
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Research query privacy audit"
            subtitle="Every anonymized cohort query recorded in research_query_audit"
          />
          <div className="border-b border-slate-100 px-5 py-3 dark:border-white/5">
            <Input
              placeholder="Filter by researcher, region, diagnosis, or study ID..."
              value={auditFilter}
              onChange={(e) => setAuditFilter(e.target.value)}
            />
          </div>
          {filteredQueryAudits.length === 0 ? (
            <div className="p-5">
              <EmptyState title="No research query audit entries match" />
            </div>
          ) : (
            <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto text-xs dark:divide-white/5">
              {filteredQueryAudits.map((log) => (
                <li key={log.id} className="space-y-1 px-5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {log.researcher_name ?? 'Researcher'}
                    </span>
                    <Badge tone="info">{log.result_group_count} k-anon groups</Badge>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">
                    Region: <span className="font-mono">{log.requested_region ?? 'national'}</span> · Diagnosis:{' '}
                    <span className="font-mono">{log.diagnosis_filter ?? 'all'}</span>
                  </p>
                  <p className="font-mono text-[11px] text-slate-400">
                    Study #{log.study_id.slice(0, 8)} · {formatDateTime(log.queried_at)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Platform settings"
            subtitle="Manage global configuration flags and quotas via admin_upsert_setting"
          />
          <div className="space-y-4 p-5">
            <form onSubmit={handleSaveSetting} className="space-y-3 rounded-xl border border-slate-200/80 p-4 dark:border-white/10">
              <Input
                label="Setting key"
                placeholder="ai_hourly_quota"
                value={settingKey}
                onChange={(e) => setSettingKey(e.target.value)}
                required
              />
              <div className="space-y-1.5">
                <label htmlFor="admin-setting-json" className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  JSON value
                </label>
                <textarea
                  id="admin-setting-json"
                  rows={3}
                  value={settingJson}
                  onChange={(e) => setSettingJson(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-surface px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
                  placeholder='{"limit": 30}'
                />
              </div>
              <Button type="submit" size="sm" loading={upsertSetting.isPending}>
                Save setting
              </Button>
            </form>

            {settings.length === 0 ? (
              <EmptyState title="No platform settings stored yet" />
            ) : (
              <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200/70 dark:divide-white/5 dark:border-white/10">
                {settings.map((s) => (
                  <li key={s.key} className="flex items-start justify-between gap-3 px-4 py-3 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="font-mono font-semibold text-slate-800 dark:text-slate-100">{s.key}</p>
                      <pre className="mt-1 overflow-x-auto rounded bg-slate-50 p-2 font-mono text-[11px] text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                        {JSON.stringify(s.value, null, 2)}
                      </pre>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setSettingKey(s.key);
                        setSettingJson(JSON.stringify(s.value, null, 2));
                      }}
                    >
                      Edit
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
