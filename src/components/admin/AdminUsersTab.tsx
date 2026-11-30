import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { Skeleton, EmptyState } from '@/components/ui/KpiCard';
import { IoSearchOutline } from 'react-icons/io5';
import { formatDateTime } from '@/lib/utils';
import { useAdminSetUserRole, useAdminUsers } from '@/hooks/queries/useAdminQueries';
import type { Role } from '@/types';

const ALL_ROLES: readonly Role[] = [
  'citizen',
  'doctor',
  'hospital',
  'laboratory',
  'pharmacy',
  'blood_bank',
  'organ_authority',
  'ambulance_driver',
  'emergency_operator',
  'emergency_responder',
  'government',
  'researcher',
  'volunteer',
  'admin',
  'super_admin',
];

export function AdminUsersTab({
  searchInput,
  onSearchInputChange,
  submittedQuery,
  onSubmitQuery,
  currentProfileId,
}: {
  searchInput: string;
  onSearchInputChange: (val: string) => void;
  submittedQuery: string;
  onSubmitQuery: (val: string) => void;
  currentProfileId?: string;
}) {
  const { data: users, isLoading } = useAdminUsers(submittedQuery);
  const setUserRole = useAdminSetUserRole();
  const [roleDrafts, setRoleDrafts] = useState<Record<string, Role>>({});

  return (
    <div className="mt-6">
      <Card>
        <CardHeader
          title="Users & RBAC management"
          subtitle="Search accounts by full name or Digital Health ID and update platform roles"
        />
        <form
          className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-end dark:border-white/5"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmitQuery(searchInput.trim());
          }}
        >
          <div className="flex-1">
            <Input
              label="Search users"
              placeholder="Name or Digital Health ID (e.g. MSH-...)"
              value={searchInput}
              onChange={(e) => onSearchInputChange(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="md">
              <IoSearchOutline className="h-4 w-4" />
              Search
            </Button>
            {submittedQuery && (
              <Button
                type="button"
                size="md"
                variant="secondary"
                onClick={() => {
                  onSearchInputChange('');
                  onSubmitQuery('');
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </form>

        {isLoading ? (
          <div className="p-5">
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (users ?? []).length === 0 ? (
          <div className="p-5">
            <EmptyState title="No users matched your search" />
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {(users ?? []).map((u) => {
              const selectedRole = roleDrafts[u.id] ?? u.role;
              const isSelf = currentProfileId === u.id;
              return (
                <li
                  key={u.id}
                  className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{u.full_name}</p>
                      <Badge tone="brand">{u.role.replace(/_/g, ' ')}</Badge>
                      <Badge tone={u.mfa_enabled ? 'success' : 'neutral'}>
                        {u.mfa_enabled ? 'MFA enabled' : 'MFA off'}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-400">
                      DHI <span className="font-mono text-slate-600 dark:text-slate-300">{u.digital_health_id}</span>
                      {u.city ? ` · ${u.city}` : ''}
                      {u.phone ? ` · ${u.phone}` : ''} · Joined {formatDateTime(u.created_at)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="w-52">
                      <Select
                        aria-label={`Role for ${u.full_name}`}
                        value={selectedRole}
                        disabled={isSelf}
                        onChange={(e) =>
                          setRoleDrafts((prev) => ({ ...prev, [u.id]: e.target.value as Role }))
                        }
                      >
                        {ALL_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r.replace(/_/g, ' ')}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Button
                      size="md"
                      variant="secondary"
                      disabled={isSelf || selectedRole === u.role}
                      loading={setUserRole.isPending}
                      onClick={() => setUserRole.mutate({ profileId: u.id, role: selectedRole })}
                    >
                      {isSelf ? 'Current admin' : 'Update role'}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
