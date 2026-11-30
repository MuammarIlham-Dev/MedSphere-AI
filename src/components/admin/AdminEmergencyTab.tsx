import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { Skeleton, EmptyState } from '@/components/ui/KpiCard';
import { IoCarOutline } from 'react-icons/io5';
import {
  useEmergencyAgencies,
  useEmergencyAgencyMembers,
  useCreateEmergencyAgency,
  useGrantResponderRoleByDhi,
  useAssignAgencyMemberByDhi,
  useAdminFleet,
  useAdminHospitals,
  useUpsertAmbulance,
} from '@/hooks/queries/useAdminQueries';
import { useUiStore } from '@/stores/uiStore';
import type { AdminFleetRow } from '@/services/admin.service';
import type { AmbulanceStatus } from '@/types';
import type { EmergencyAgencyType } from '@/types/emergencyAgency';

export function AdminEmergencyTab() {
  const toast = useUiStore((s) => s.toast);
  const { data: agencies, isLoading: loadingAgencies } = useEmergencyAgencies();
  const { data: members } = useEmergencyAgencyMembers();
  const { data: fleet, isLoading: loadingFleet } = useAdminFleet();
  const { data: hospitals } = useAdminHospitals();

  const createAgency = useCreateEmergencyAgency();
  const grantResponderRole = useGrantResponderRoleByDhi();
  const assignMember = useAssignAgencyMemberByDhi();
  const upsertAmbulance = useUpsertAmbulance();

  const [agencyName, setAgencyName] = useState('');
  const [agencyType, setAgencyType] = useState<EmergencyAgencyType>('ems');
  const [agencyLicense, setAgencyLicense] = useState('');
  const [agencyPhone, setAgencyPhone] = useState('');
  const [agencyCity, setAgencyCity] = useState('');
  const [agencyLat, setAgencyLat] = useState('');
  const [agencyLng, setAgencyLng] = useState('');

  const [responderDhi, setResponderDhi] = useState('');
  const [selectedAgencyId, setSelectedAgencyId] = useState('');
  const [memberRole, setMemberRole] = useState('responder');
  const [autoGrantResponder, setAutoGrantResponder] = useState(true);

  const [vehicleNo, setVehicleNo] = useState('');
  const [ambulanceType, setAmbulanceType] = useState<'bls' | 'als' | 'icu'>('als');
  const [ambulanceStatus, setAmbulanceStatus] = useState<AmbulanceStatus>('available');
  const [ambulanceHospitalId, setAmbulanceHospitalId] = useState('');
  const [driverDhi, setDriverDhi] = useState('');
  const [equipmentInput, setEquipmentInput] = useState('');

  const agencyNameById = useMemo(
    () => new Map((agencies ?? []).map((a) => [a.id, `${a.name} (${a.agency_type.toUpperCase()})`])),
    [agencies],
  );

  const handleCreateAgency = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedName = agencyName.trim();
    const trimmedLicense = agencyLicense.trim();
    if (!trimmedName || !trimmedLicense) {
      toast('error', 'Agency name and license number are required');
      return;
    }
    const parsedLat = agencyLat.trim() ? Number(agencyLat) : undefined;
    const parsedLng = agencyLng.trim() ? Number(agencyLng) : undefined;
    if (parsedLat !== undefined && (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90)) {
      toast('error', 'Latitude must be between -90 and 90');
      return;
    }
    if (parsedLng !== undefined && (!Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180)) {
      toast('error', 'Longitude must be between -180 and 180');
      return;
    }

    createAgency.mutate(
      {
        name: trimmedName,
        agencyType,
        licenseNo: trimmedLicense,
        phone: agencyPhone.trim() || undefined,
        city: agencyCity.trim() || undefined,
        lat: parsedLat,
        lng: parsedLng,
      },
      {
        onSuccess: (created) => {
          setAgencyName('');
          setAgencyLicense('');
          setAgencyPhone('');
          setAgencyCity('');
          setAgencyLat('');
          setAgencyLng('');
          if (created?.id) setSelectedAgencyId(created.id);
        },
      },
    );
  };

  const handleAssignResponder = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const targetAgency = selectedAgencyId || agencies?.[0]?.id || '';
    if (!targetAgency) {
      toast('error', 'Create or select an emergency agency first');
      return;
    }
    if (!responderDhi.trim()) {
      toast('error', 'Responder Digital Health ID is required');
      return;
    }
    assignMember.mutate(
      {
        agencyId: targetAgency,
        digitalHealthId: responderDhi.trim(),
        memberRole,
        active: true,
        grantResponderRole: autoGrantResponder,
      },
      {
        onSuccess: () => {
          setResponderDhi('');
        },
      },
    );
  };

  const handleUpsertAmbulance = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!vehicleNo.trim()) {
      toast('error', 'Vehicle registration number is required');
      return;
    }
    upsertAmbulance.mutate(
      {
        vehicleNo: vehicleNo.trim(),
        type: ambulanceType,
        hospitalId: ambulanceHospitalId || null,
        driverDhi: driverDhi.trim() || null,
        equipment: equipmentInput
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
        status: ambulanceStatus,
      },
      {
        onSuccess: () => {
          setVehicleNo('');
          setDriverDhi('');
          setEquipmentInput('');
        },
      },
    );
  };

  const populateAmbulanceForm = (row: AdminFleetRow) => {
    setVehicleNo(row.vehicle_no);
    const normalizedType = row.type.toLowerCase();
    setAmbulanceType(
      normalizedType === 'bls' || normalizedType === 'icu' ? normalizedType : 'als',
    );
    setAmbulanceStatus(row.status);
    setAmbulanceHospitalId(row.hospital_id ?? '');
    setEquipmentInput((row.equipment ?? []).join(', '));
    setDriverDhi('');
  };

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader
          title="Emergency agencies & responder onboarding"
          subtitle="Provision multi-agency EMS, fire, police, and rescue units and assign responders by DHI"
        />
        <div className="space-y-6 p-5">
          <form onSubmit={handleCreateAgency} className="space-y-3 rounded-xl border border-slate-200/80 p-4 dark:border-white/10">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Create verified agency</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Agency name"
                placeholder="Dhaka Metro Fire Unit"
                value={agencyName}
                onChange={(e) => setAgencyName(e.target.value)}
                required
              />
              <Select
                label="Agency type"
                value={agencyType}
                onChange={(e) => setAgencyType(e.target.value as EmergencyAgencyType)}
              >
                <option value="ems">EMS</option>
                <option value="fire">Fire Service</option>
                <option value="police">Police</option>
                <option value="rescue">Rescue</option>
              </Select>
              <Input
                label="License / unit code"
                placeholder="FIRE-DHK-01"
                value={agencyLicense}
                onChange={(e) => setAgencyLicense(e.target.value)}
                required
              />
              <Input
                label="City"
                placeholder="Dhaka"
                value={agencyCity}
                onChange={(e) => setAgencyCity(e.target.value)}
              />
              <Input
                label="Dispatch phone"
                placeholder="+8801..."
                value={agencyPhone}
                onChange={(e) => setAgencyPhone(e.target.value)}
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  label="Latitude"
                  type="number"
                  step="any"
                  placeholder="23.8103"
                  value={agencyLat}
                  onChange={(e) => setAgencyLat(e.target.value)}
                />
                <Input
                  label="Longitude"
                  type="number"
                  step="any"
                  placeholder="90.4125"
                  value={agencyLng}
                  onChange={(e) => setAgencyLng(e.target.value)}
                />
              </div>
            </div>
            <Button type="submit" size="sm" loading={createAgency.isPending}>
              Create emergency agency
            </Button>
          </form>

          <form onSubmit={handleAssignResponder} className="space-y-3 rounded-xl border border-slate-200/80 p-4 dark:border-white/10">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Grant responder role &amp; assign agency by DHI
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Responder Digital Health ID"
                placeholder="MSH-XXXXXXXXXX"
                value={responderDhi}
                onChange={(e) => setResponderDhi(e.target.value)}
                required
              />
              <Select
                label="Target emergency agency"
                value={selectedAgencyId || agencies?.[0]?.id || ''}
                onChange={(e) => setSelectedAgencyId(e.target.value)}
              >
                {(agencies ?? []).length === 0 && <option value="">No verified agencies available</option>}
                {(agencies ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.agency_type.toUpperCase()}{a.city ? ` · ${a.city}` : ''})
                  </option>
                ))}
              </Select>
              <Select
                label="Agency member role"
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value)}
              >
                <option value="responder">Responder</option>
                <option value="lead">Unit Lead</option>
                <option value="dispatcher">Agency Dispatcher</option>
              </Select>
              <label className="flex items-center gap-2 self-end pb-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={autoGrantResponder}
                  onChange={(e) => setAutoGrantResponder(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-brand-600"
                />
                Auto-grant <code className="font-mono">emergency_responder</code> role
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={grantResponderRole.isPending}
                onClick={() => {
                  if (!responderDhi.trim()) {
                    toast('error', 'Enter a Digital Health ID first');
                    return;
                  }
                  grantResponderRole.mutate(responderDhi.trim());
                }}
              >
                Grant responder role only
              </Button>
              <Button type="submit" size="sm" loading={assignMember.isPending}>
                Assign responder to agency
              </Button>
            </div>
          </form>

          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Registered agencies ({agencies?.length ?? 0})
            </p>
            {loadingAgencies ? (
              <Skeleton className="h-16 w-full" />
            ) : (agencies ?? []).length === 0 ? (
              <EmptyState title="No emergency agencies configured" />
            ) : (
              <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200/70 dark:divide-white/5 dark:border-white/10">
                {(agencies ?? []).map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <div>
                      <p className="font-medium">
                        {a.name} · <span className="uppercase text-brand-600">{a.agency_type}</span>
                      </p>
                      <p className="text-xs text-slate-400">
                        License {a.license_no}
                        {a.city ? ` · ${a.city}` : ''}
                        {a.phone ? ` · ${a.phone}` : ''}
                      </p>
                    </div>
                    <Badge tone={a.is_active && a.verification === 'verified' ? 'success' : 'warning'}>
                      {a.verification}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {(members ?? []).length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Agency responder roster ({members?.length ?? 0})
              </p>
              <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200/70 dark:divide-white/5 dark:border-white/10">
                {(members ?? []).map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <div>
                      <p className="text-sm font-medium">
                        {m.profiles?.full_name ?? m.user_id.slice(0, 8)} ·{' '}
                        <span className="font-mono text-slate-500">{m.profiles?.digital_health_id ?? '—'}</span>
                      </p>
                      <p className="text-slate-400">
                        {agencyNameById.get(m.agency_id) ?? m.agency_id.slice(0, 8)} · {m.member_role}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={m.is_active ? 'success' : 'neutral'}>
                        {m.is_active ? 'Active' : 'Inactive'}
                      </Badge>
                      {m.profiles?.digital_health_id && (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={assignMember.isPending}
                          onClick={() =>
                            assignMember.mutate({
                              agencyId: m.agency_id,
                              digitalHealthId: m.profiles?.digital_health_id ?? '',
                              memberRole: m.member_role,
                              active: !m.is_active,
                              grantResponderRole: false,
                            })
                          }
                        >
                          {m.is_active ? 'Deactivate' : 'Activate'}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Ambulance fleet manager"
          subtitle="Register or reassign BLS, ALS, and ICU ambulances, drivers, and operational status"
        />
        <div className="space-y-6 p-5">
          <form onSubmit={handleUpsertAmbulance} className="space-y-3 rounded-xl border border-slate-200/80 p-4 dark:border-white/10">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Upsert / assign ambulance</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Vehicle number"
                placeholder="DHK-AMB-401"
                value={vehicleNo}
                onChange={(e) => setVehicleNo(e.target.value)}
                required
              />
              <Select
                label="Life support tier"
                value={ambulanceType}
                onChange={(e) => setAmbulanceType(e.target.value as 'bls' | 'als' | 'icu')}
              >
                <option value="bls">BLS (Basic Life Support)</option>
                <option value="als">ALS (Advanced Life Support)</option>
                <option value="icu">ICU (Mobile Intensive Care)</option>
              </Select>
              <Select
                label="Fleet status"
                value={ambulanceStatus}
                disabled={ambulanceStatus === 'dispatched' || ambulanceStatus === 'busy'}
                onChange={(e) => setAmbulanceStatus(e.target.value as AmbulanceStatus)}
              >
                <option value="available">Available</option>
                <option value="maintenance">Maintenance</option>
                <option value="offline">Offline</option>
                {(ambulanceStatus === 'dispatched' || ambulanceStatus === 'busy') && (
                  <option value={ambulanceStatus}>{ambulanceStatus}</option>
                )}
              </Select>
              <Select
                label="Assigned hospital"
                value={ambulanceHospitalId}
                onChange={(e) => setAmbulanceHospitalId(e.target.value)}
              >
                <option value="">Independent / Unassigned</option>
                {(hospitals ?? []).map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                    {h.city ? ` (${h.city})` : ''}
                  </option>
                ))}
              </Select>
              <Input
                label="Driver Digital Health ID (optional)"
                placeholder="MSH-XXXXXXXXXX"
                value={driverDhi}
                onChange={(e) => setDriverDhi(e.target.value)}
              />
              <Input
                label="Onboard equipment (comma-separated)"
                placeholder="AED, Oxygen, Ventilator"
                value={equipmentInput}
                onChange={(e) => setEquipmentInput(e.target.value)}
              />
            </div>
            <Button type="submit" size="sm" loading={upsertAmbulance.isPending}>
              <IoCarOutline className="h-4 w-4" />
              Save ambulance unit
            </Button>
          </form>

          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Active fleet ({fleet?.length ?? 0})
            </p>
            {loadingFleet ? (
              <Skeleton className="h-24 w-full" />
            ) : (fleet ?? []).length === 0 ? (
              <EmptyState title="No ambulances registered yet" />
            ) : (
              <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200/70 dark:divide-white/5 dark:border-white/10">
                {(fleet ?? []).map((row) => (
                  <li key={row.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold">{row.vehicle_no}</span>
                        <Badge tone="brand">{row.type.toUpperCase()}</Badge>
                        <Badge
                          tone={
                            row.status === 'available'
                              ? 'success'
                              : row.status === 'dispatched' || row.status === 'busy'
                                ? 'info'
                                : row.status === 'maintenance'
                                  ? 'warning'
                                  : 'neutral'
                          }
                        >
                          {row.status}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-slate-400">
                        {row.hospital_name ? `Hospital: ${row.hospital_name}` : 'Independent'} ·{' '}
                        {row.driver_name ? `Driver: ${row.driver_name}` : 'No driver assigned'}
                      </p>
                      {(row.equipment ?? []).length > 0 && (
                        <p className="mt-0.5 text-xs text-slate-500">Equipment: {row.equipment.join(', ')}</p>
                      )}
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => populateAmbulanceForm(row)}>
                      Edit
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
