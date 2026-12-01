import { useEffect, useMemo, useState } from 'react';
import { PageTransition } from '@/components/transitions/PageTransition';
import { PageHeader, EmptyState, Skeleton, KpiCard } from '@/components/ui/KpiCard';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  IoAlertCircleOutline,
  IoPulseOutline,
  IoLocationOutline,
  IoNavigateOutline,
  IoCheckmarkCircleOutline,
  IoCloseCircleOutline,
  IoRefreshOutline,
  IoMedkitOutline,
  IoCallOutline,
  IoVolumeMuteOutline,
  IoWarningOutline,
} from 'react-icons/io5';
import {
  useAmbulanceTrack,
  useAssignEmergencyHospital,
  useEmergencyCurrentDispatch,
  useEmergencyDispatchCandidates,
  useEmergencyMedicalId,
  useEmergencyStatusAction,
  useDispatchNearest,
  useDispatchSpecificAmbulance,
  useCancelEmergencyDispatch,
  useVerifiedErHospitals,
  useTriggerEscalation,
} from '@/hooks/queries/useEmergencyQueries';
import {
  useEmergencyAgencyDispatches,
  useDispatchRequiredEmergencyAgencies,
  useEmergencyAgencyCancelAction,
  useResolveNonAmbulanceEmergency,
} from '@/hooks/queries/useEmergencyAgencyQueries';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { emergencyService, type VerifiedErHospital } from '@/services/emergency.service';
import type { EmergencyDispatchCandidate } from '@/types/emergency';
import { formatDateTime } from '@/lib/utils';
import { emergencyChannel, sosOperatorChannel } from '@/lib/emergencyAbly';
import { useAuthStore } from '@/stores/authStore';

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

function estimateEtaMinutes(distanceKm: number | null | undefined, speedKmh = 35): number | null {
  if (distanceKm == null || !Number.isFinite(distanceKm)) return null;
  return Math.max(1, Math.round((distanceKm / speedKmh) * 60));
}

function LiveLocation({
  ambulanceId,
  sceneLat,
  sceneLng,
}: {
  ambulanceId: string | null;
  sceneLat: number;
  sceneLng: number;
}) {
  const location = useAmbulanceTrack(ambulanceId ?? undefined);
  if (!ambulanceId) return null;

  const liveDistanceKm = location ? haversineKm(location.lat, location.lng, sceneLat, sceneLng) : null;
  const etaMin = estimateEtaMinutes(liveDistanceKm);

  return (
    <div className="rounded-xl border border-slate-200 p-3 dark:border-white/10">
      <div className="flex items-center justify-between gap-2 text-sm font-semibold">
        <span className="flex items-center gap-2">
          <span className="h-2 w-2 animate-pulse rounded-full bg-success" /> Ambulance GPS
        </span>
        {liveDistanceKm != null && etaMin != null && (
          <Badge tone="info">{liveDistanceKm.toFixed(1)} km · ~{etaMin} min ETA</Badge>
        )}
      </div>
      {location ? (
        <>
          <p className="mt-1 font-mono text-xs text-muted-foreground">{location.lat.toFixed(5)}, {location.lng.toFixed(5)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Updated {formatDateTime(location.at)}</p>
        </>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">Waiting for the driver's next GPS sample.</p>
      )}
    </div>
  );
}

function TacticalRadarSvg({
  incidentLat,
  incidentLng,
  candidates,
  hospitals,
  assignedAmbulanceLoc,
}: {
  incidentLat: number;
  incidentLng: number;
  candidates: EmergencyDispatchCandidate[];
  hospitals: VerifiedErHospital[];
  assignedAmbulanceLoc: { lat: number; lng: number } | null;
}) {
  const SIZE = 240;
  const CENTER = SIZE / 2;
  const MAX_RADIUS_PX = 96;

  const kmPerDegLat = 111.32;
  const kmPerDegLng = Math.max(20, 111.32 * Math.cos((incidentLat * Math.PI) / 180));

  const project = (lat: number, lng: number) => ({
    dxKm: (lng - incidentLng) * kmPerDegLng,
    dyKm: (lat - incidentLat) * kmPerDegLat,
  });

  const rawPoints = [
    ...candidates
      .filter((c) => c.current_lat != null && c.current_lng != null)
      .map((c) => ({
        kind: 'ambulance' as const,
        id: c.ambulance_id,
        label: c.vehicle_no,
        diversion: false,
        ...project(c.current_lat!, c.current_lng!),
      })),
    ...(assignedAmbulanceLoc
      ? [
          {
            kind: 'assigned' as const,
            id: 'assigned-amb',
            label: 'Assigned',
            diversion: false,
            ...project(assignedAmbulanceLoc.lat, assignedAmbulanceLoc.lng),
          },
        ]
      : []),
    ...hospitals
      .filter((h) => h.lat != null && h.lng != null)
      .slice(0, 8)
      .map((h) => ({
        kind: 'hospital' as const,
        id: h.id,
        label: h.name.slice(0, 14),
        diversion: Boolean(h.er_diversion),
        ...project(h.lat!, h.lng!),
      })),
  ];

  const maxDistKm = Math.max(
    5,
    ...rawPoints.map((p) => Math.hypot(p.dxKm, p.dyKm)),
  );
  const scaleKm = Math.ceil(maxDistKm * 1.15);

  const toCoords = (dxKm: number, dyKm: number) => ({
    x: CENTER + (dxKm / scaleKm) * MAX_RADIUS_PX,
    y: CENTER - (dyKm / scaleKm) * MAX_RADIUS_PX,
  });

  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-950 p-4 text-slate-100 dark:border-white/10">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-200">Tactical Dispatch Radar (Radius {scaleKm} km)</span>
        <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-red-500" /> Incident</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-400" /> Ambulance</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-cyan-400" /> ER Hospital</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" /> Diversion</span>
        </div>
      </div>
      <div className="flex justify-center">
        <svg
          width={SIZE}
          height={SIZE}
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          role="img"
          aria-label="Relative emergency coordinate radar plot"
          className="max-w-full"
        >
          <title>Relative coordinate radar centered on SOS incident</title>
          <desc>Shows nearby available ambulances, assigned unit, and verified ER hospitals around the incident.</desc>
          <circle cx={CENTER} cy={CENTER} r={MAX_RADIUS_PX} fill="#0f172a" stroke="#1e293b" strokeWidth="1" />
          <circle cx={CENTER} cy={CENTER} r={MAX_RADIUS_PX * 0.66} fill="none" stroke="#1e293b" strokeDasharray="3 3" />
          <circle cx={CENTER} cy={CENTER} r={MAX_RADIUS_PX * 0.33} fill="none" stroke="#1e293b" strokeDasharray="3 3" />
          <line x1={CENTER} y1={14} x2={CENTER} y2={SIZE - 14} stroke="#1e293b" strokeWidth="1" />
          <line x1={14} y1={CENTER} x2={SIZE - 14} y2={CENTER} stroke="#1e293b" strokeWidth="1" />
          <text x={CENTER - 4} y={12} fill="#64748b" fontSize="9">N</text>
          <text x={CENTER - 4} y={SIZE - 4} fill="#64748b" fontSize="9">S</text>
          <text x={SIZE - 12} y={CENTER + 3} fill="#64748b" fontSize="9">E</text>
          <text x={4} y={CENTER + 3} fill="#64748b" fontSize="9">W</text>

          {rawPoints.map((pt) => {
            const { x, y } = toCoords(pt.dxKm, pt.dyKm);
            const fill =
              pt.kind === 'assigned'
                ? '#3b82f6'
                : pt.kind === 'ambulance'
                  ? '#34d399'
                  : pt.diversion
                    ? '#f59e0b'
                    : '#22d3ee';
            return (
              <g key={`${pt.kind}-${pt.id}`}>
                <circle cx={x} cy={y} r={pt.kind === 'assigned' ? 5.5 : 4.5} fill={fill} stroke="#0f172a" strokeWidth="1.5" />
                <text x={Math.min(SIZE - 54, Math.max(6, x + 6))} y={Math.max(12, y - 5)} fill="#cbd5e1" fontSize="8">
                  {pt.label}
                </text>
              </g>
            );
          })}

          <circle cx={CENTER} cy={CENTER} r="6" fill="#ef4444" stroke="#ffffff" strokeWidth="1.5" />
        </svg>
      </div>
    </div>
  );
}

export default function EmergencyDashboard() {
  const profile = useAuthStore((s) => s.profile);
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string>();
  const { data: emergencies, isLoading } = useQuery({
    queryKey: ['active-emergencies'],
    queryFn: emergencyService.listActive,
    refetchInterval: 15_000,
  });

  const hasProfile = Boolean(profile);
  const profileCity = profile?.city;

  useEffect(() => {
    if (!hasProfile) return;
    const ch = emergencyChannel(sosOperatorChannel(profileCity));
    const onUpdate = () => {
      void qc.invalidateQueries({ queryKey: ['active-emergencies'] });
      if (selectedId) {
        void qc.invalidateQueries({ queryKey: ['emergency-current-dispatch', selectedId] });
        void qc.invalidateQueries({ queryKey: ['emergency-dispatch-candidates', selectedId] });
        void qc.invalidateQueries({ queryKey: ['emergency-medical-id', selectedId] });
      }
    };
    Promise.resolve(ch.subscribe('emergency:update', onUpdate)).catch(() => undefined);
    return () => { Promise.resolve(ch.unsubscribe('emergency:update', onUpdate)).catch(() => undefined); };
  }, [hasProfile, profileCity, qc, selectedId]);

  const selected = emergencies?.find((e) => e.id === selectedId);
  const isAmbulanceEligible = Boolean(
    selected && ['medical', 'accident', 'other'].includes(selected.type),
  );
  const medicalId = useEmergencyMedicalId(selected?.id);
  const candidates = useEmergencyDispatchCandidates(isAmbulanceEligible ? selectedId : undefined);
  const currentDispatch = useEmergencyCurrentDispatch(selectedId);
  const activeDispatch =
    currentDispatch.data?.id && currentDispatch.data.ambulance_id && currentDispatch.data.status
      ? currentDispatch.data
      : null;
  const assignedAmbTrack = useAmbulanceTrack(selected?.assigned_ambulance_id ?? undefined);
  const agencyDispatches = useEmergencyAgencyDispatches(selectedId, profile?.city);
  const dispatchNearest = useDispatchNearest();
  const dispatchSpecific = useDispatchSpecificAmbulance();
  const escalateAgencies = useTriggerEscalation();
  const dispatchAgencies = useDispatchRequiredEmergencyAgencies();
  const cancelDispatch = useCancelEmergencyDispatch();
  const cancelAgencyDispatch = useEmergencyAgencyCancelAction();
  const statusAction = useEmergencyStatusAction();
  const resolveNonAmbulance = useResolveNonAmbulanceEmergency();
  const erHospitals = useVerifiedErHospitals(selected?.city ?? undefined, Boolean(selected));
  const assignHospital = useAssignEmergencyHospital();
  const [hospitalChoice, setHospitalChoice] = useState('');

  const activeHospitalId = hospitalChoice || selected?.assigned_hospital_id || '';
  const selectedHospital = useMemo(
    () => (erHospitals.data ?? []).find((h) => h.id === activeHospitalId) ?? null,
    [erHospitals.data, activeHospitalId],
  );
  const hospitalDistanceKm = useMemo(() => {
    if (!selected || !selectedHospital || selectedHospital.lat == null || selectedHospital.lng == null) return null;
    return haversineKm(selected.lat, selected.lng, selectedHospital.lat, selectedHospital.lng);
  }, [selected, selectedHospital]);

  return (
    <PageTransition>
      <PageHeader title="Emergency Dispatch" subtitle="Region-scoped SOS operations, Medical ID triage, tactical radar, unit selection, and ER diversion control." />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <KpiCard label="Active SOS" value={emergencies?.filter((e) => e.status === 'active').length ?? 0} icon={<IoAlertCircleOutline className="h-5 w-5 text-danger" />} />
        <KpiCard label="On response" value={emergencies?.filter((e) => ['dispatched','on_scene','transporting','arrived'].includes(e.status)).length ?? 0} icon={<IoNavigateOutline className="h-5 w-5 text-info" />} />
        <KpiCard label="Arrived at ER" value={emergencies?.filter((e) => e.status === 'arrived').length ?? 0} icon={<IoPulseOutline className="h-5 w-5 text-warning" />} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <Card>
          <CardHeader title="Live SOS feed" subtitle="Operators see only events within their dispatch region." />
          <div className="divide-y divide-slate-100 dark:divide-white/5">
            {isLoading && <div className="p-5"><Skeleton className="h-28 w-full" /></div>}
            {!isLoading && !emergencies?.length && <div className="p-10"><EmptyState title="No active emergencies" hint="New SOS events arrive through Ably, with database polling as the fallback." /></div>}
            {emergencies?.map((e) => {
              const dispatchable = e.status === 'active' && ['medical','accident','other'].includes(e.type);
              return (
                <div
                  key={e.id}
                  className={`flex flex-col gap-4 p-5 transition hover:bg-slate-50 dark:hover:bg-surface-dark-muted lg:flex-row lg:items-center lg:justify-between ${e.id === selectedId ? 'bg-brand-50/50 dark:bg-brand-950/20' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(e.id);
                      setHospitalChoice('');
                    }}
                    aria-label={`Select SOS-${e.id.slice(0, 6).toUpperCase()}`}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={e.status === 'active' ? 'danger' : 'info'}>{e.status.replace('_',' ').toUpperCase()}</Badge>
                      <span className="text-sm font-semibold">SOS-{e.id.slice(0, 6).toUpperCase()}</span>
                      {e.silent_mode && (
                        <Badge tone="warning">
                          <IoVolumeMuteOutline /> SILENT
                        </Badge>
                      )}
                      <span className="text-xs text-muted-foreground">{e.city ?? 'National'}</span>
                      <span className="text-xs text-muted-foreground">{formatDateTime(e.created_at)}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-4 text-sm">
                      <span className="flex items-center gap-2"><IoPulseOutline className="text-danger-500" />{e.type} emergency</span>
                      <span className="flex items-center gap-2"><IoLocationOutline className="text-brand-500" />{e.lat.toFixed(4)}, {e.lng.toFixed(4)}</span>
                    </div>
                    {e.address && <p className="mt-1 truncate text-xs text-muted-foreground">{e.address}</p>}
                  </button>

                  <div className="shrink-0">
                    {dispatchable && (
                      <Button
                        onClick={() => dispatchNearest.mutate(e.id)}
                        loading={dispatchNearest.isPending && dispatchNearest.variables === e.id}
                      >
                        <IoNavigateOutline className="mr-2" /> Offer nearest
                      </Button>
                    )}
                    {e.status === 'active' && !dispatchable && (
                      <span className="rounded-xl border border-warning-200 bg-warning-50 px-3 py-2 text-xs font-medium text-warning-800 dark:border-warning-900 dark:bg-warning-950/30 dark:text-warning-300">
                        {e.type === 'fire' ? 'Fire agency required' : e.type === 'police' ? 'Police agency required' : 'Specialized routing'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <CardHeader title={selected ? `SOS-${selected.id.slice(0,6).toUpperCase()}` : 'Select an emergency'} subtitle={selected ? 'Dispatch control center' : 'Choose an event from the live feed.'} />
          {!selected && <div className="p-8"><EmptyState title="No event selected" hint="Select an SOS to view patient Medical ID, tactical radar, and dispatch controls." /></div>}
          {selected && (
            <div className="space-y-4 p-5">
              <div className="rounded-2xl bg-surface-muted p-4 dark:bg-surface-dark-muted">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold">Current state</span>
                  <div className="flex items-center gap-2">
                    {selected.silent_mode && <Badge tone="warning">SILENT SOS</Badge>}
                    <Badge tone={selected.status === 'active' ? 'danger' : 'info'}>{selected.status.replace('_',' ').toUpperCase()}</Badge>
                  </div>
                </div>
                <p className="mt-2 text-sm">{selected.type} emergency · {selected.city ?? 'National'}</p>
                <a className="mt-2 flex items-center gap-2 text-xs text-brand-600 hover:underline" href={`https://www.google.com/maps/search/?api=1&query=${selected.lat},${selected.lng}`} target="_blank" rel="noreferrer">
                  <IoLocationOutline /> Open incident coordinates
                </a>
              </div>

              {/* Patient Emergency Medical ID Card */}
              <div className="rounded-2xl border border-danger-200 bg-danger-50/40 p-4 dark:border-danger-900/60 dark:bg-danger-950/20">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="flex items-center gap-2 text-sm font-bold text-danger-800 dark:text-danger-200">
                    <IoMedkitOutline /> Patient Emergency Medical ID
                  </span>
                  {medicalId.data?.blood_group && (
                    <Badge tone="danger">Blood: {medicalId.data.blood_group}</Badge>
                  )}
                </div>
                {medicalId.isLoading && <Skeleton className="h-14 w-full" />}
                {!medicalId.isLoading && medicalId.data && (
                  <div className="space-y-2 text-xs">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">
                      {medicalId.data.full_name} · DHI {medicalId.data.digital_health_id}
                    </p>
                    {medicalId.data.silent_mode && (
                      <p className="font-semibold text-amber-800 dark:text-amber-200">
                        Discreet Approach Requested{medicalId.data.emergency_notes ? `: "${medicalId.data.emergency_notes}"` : ''}
                      </p>
                    )}
                    {!medicalId.data.silent_mode && medicalId.data.emergency_notes && (
                      <p className="text-slate-600 dark:text-slate-300">Note: {medicalId.data.emergency_notes}</p>
                    )}
                    {(() => {
                      const allergies = Array.isArray(medicalId.data.allergies) ? medicalId.data.allergies : [];
                      const conditions = Array.isArray(medicalId.data.chronic_conditions)
                        ? medicalId.data.chronic_conditions
                        : [];
                      const contacts = Array.isArray(medicalId.data.emergency_contacts)
                        ? medicalId.data.emergency_contacts
                        : [];
                      return (
                        <>
                          <div className="flex flex-wrap gap-1.5">
                            {allergies.length > 0 ? (
                              allergies.map((a) => (
                                <Badge key={a} tone="danger">Allergy: {a}</Badge>
                              ))
                            ) : (
                              <Badge tone="neutral">No documented allergies</Badge>
                            )}
                            {conditions.map((c) => (
                              <Badge key={c} tone="warning">Condition: {c}</Badge>
                            ))}
                          </div>
                          {contacts.length > 0 && (
                            <div className="pt-1 flex flex-wrap gap-3">
                              {contacts.map((c, idx) => (
                                <a key={idx} href={`tel:${c.phone}`} className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline dark:text-brand-300">
                                  <IoCallOutline /> ICE: {c.name} ({c.phone})
                                </a>
                              ))}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>

              {/* Relative Coordinate Tactical Radar */}
              <TacticalRadarSvg
                incidentLat={selected.lat}
                incidentLng={selected.lng}
                candidates={candidates.data ?? []}
                hospitals={erHospitals.data ?? []}
                assignedAmbulanceLoc={assignedAmbTrack}
              />

              {/* Receiving Hospital ER & Diversion Status */}
              <div className="rounded-2xl border border-slate-200 p-4 dark:border-white/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">Receiving Hospital / ER Intake</p>
                  {hospitalDistanceKm != null && (
                    <Badge tone="info">
                      Scene → ER: {hospitalDistanceKm.toFixed(1)} km (~{estimateEtaMinutes(hospitalDistanceKm)} min)
                    </Badge>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {selected.assigned_hospital_id
                    ? `Assigned hospital ID ${selected.assigned_hospital_id.slice(0, 8)}… notified via ER pre-alert.`
                    : 'Select a verified hospital with open ICU/ER beds to send a critical pre-arrival alert.'}
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <select
                    aria-label="Receiving hospital"
                    value={activeHospitalId}
                    onChange={(e) => setHospitalChoice(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-300 bg-surface px-3 py-2 text-sm dark:border-white/15 dark:bg-surface-dark-muted dark:text-white"
                  >
                    <option value="">Select verified ER hospital</option>
                    {(erHospitals.data ?? []).map((h) => {
                      const dist = h.lat != null && h.lng != null ? haversineKm(selected.lat, selected.lng, h.lat, h.lng) : null;
                      return (
                        <option key={h.id} value={h.id}>
                          {h.er_diversion ? '[DIVERSION] ' : ''}
                          {h.name}{h.city ? ` (${h.city})` : ''}
                          {h.trauma_level ? ` · Trauma L${h.trauma_level}` : ''}
                          {` · ${h.icu_available} ICU / ${h.beds_available} beds`}
                          {dist != null ? ` · ${dist.toFixed(1)} km` : ''}
                        </option>
                      );
                    })}
                  </select>
                  <Button
                    size="sm"
                    loading={assignHospital.isPending}
                    disabled={!activeHospitalId}
                    onClick={() => {
                      if (!activeHospitalId) return;
                      assignHospital.mutate({ emergencyId: selected.id, hospitalId: activeHospitalId });
                    }}
                  >
                    Notify ER
                  </Button>
                </div>
                {selectedHospital && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    {selectedHospital.trauma_level && (
                      <Badge tone="brand">Trauma Level {selectedHospital.trauma_level}</Badge>
                    )}
                    {selectedHospital.er_diversion ? (
                      <Badge tone="danger">
                        <IoWarningOutline /> ER DIVERSION ACTIVE — Prefer alternate facility
                      </Badge>
                    ) : (
                      <Badge tone="success">ER Open ({selectedHospital.icu_available} ICU / {selectedHospital.beds_available} beds)</Badge>
                    )}
                  </div>
                )}
              </div>

              {currentDispatch.isLoading && <Skeleton className="h-20 w-full" />}
              {agencyDispatches.isLoading && <Skeleton className="h-28 w-full" />}

              {(selected.status === 'active' && selected.type !== 'medical') || (agencyDispatches.data?.length ?? 0) > 0 ? (
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-white/10">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold">Multi-agency response</p>
                      <p className="text-xs text-muted-foreground">Fire, Police, Rescue and EMS agency routing &amp; expiry escalation.</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {['active', 'dispatched', 'on_scene'].includes(selected.status) && selected.type !== 'medical' && (
                        <Button
                          size="sm"
                          loading={dispatchAgencies.isPending}
                          onClick={() => dispatchAgencies.mutate(selected.id)}
                        >
                          Dispatch required services
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={escalateAgencies.isPending}
                        onClick={() => escalateAgencies.mutate(selected.id)}
                      >
                        Escalate Expired Agency Offers
                      </Button>
                    </div>
                  </div>

                  <div className="mt-3 space-y-2">
                    {!agencyDispatches.isLoading && (agencyDispatches.data?.length ?? 0) === 0 && (
                      <p className="text-sm text-muted-foreground">No agency dispatch record yet.</p>
                    )}
                    {agencyDispatches.data?.map((d) => (
                      <div key={d.dispatch_id} className="rounded-xl border border-slate-200 p-3 dark:border-white/10">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold">{d.agency_name}</p>
                            <p className="text-xs capitalize text-muted-foreground">{d.agency_type} · {d.distance_km != null ? Number(d.distance_km).toFixed(1) + ' km' : 'distance unknown'}</p>
                          </div>
                          <Badge tone={
                            ['acknowledged','en_route','on_scene','completed'].includes(d.status) ? 'success'
                              : d.status === 'declined' || d.status === 'timed_out' ? 'warning'
                              : d.status === 'cancelled' ? 'neutral'
                              : 'info'
                          }>
                            {d.status.replace('_',' ').toUpperCase()}
                          </Badge>
                        </div>
                        {d.status === 'offered' && (
                          <div className="mt-2 flex items-center justify-between gap-3">
                            <span className="text-[11px] text-muted-foreground">Offer expires {formatDateTime(d.expires_at)}</span>
                            <Button
                              variant="ghost"
                              loading={cancelAgencyDispatch.isPending}
                              onClick={() => cancelAgencyDispatch.mutate({ dispatchId:d.dispatch_id, emergencyId:selected.id })}
                            >
                              Cancel offer
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {activeDispatch && (
                <div className="rounded-2xl border border-brand-200 p-4 dark:border-brand-900">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold">Ambulance {activeDispatch.ambulance_id.slice(0,8)}…</p>
                      <p className="text-xs text-muted-foreground">
                        {activeDispatch.status === 'offered' ? 'Awaiting driver acknowledgement' : 'Driver accepted dispatch'}
                        {activeDispatch.distance_km != null
                          ? ` · ${Number(activeDispatch.distance_km).toFixed(1)} km (~${estimateEtaMinutes(Number(activeDispatch.distance_km))} min ETA)`
                          : ''}
                      </p>
                    </div>
                    <Badge tone={activeDispatch.status === 'accepted' ? 'success' : 'warning'}>{activeDispatch.status.toUpperCase()}</Badge>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {activeDispatch.status === 'offered' && selected.status === 'active' && (
                      <Button variant="ghost" loading={cancelDispatch.isPending} onClick={() => cancelDispatch.mutate({ dispatchId: activeDispatch.id, emergencyId: selected.id })}>
                        <IoCloseCircleOutline className="mr-2" /> Cancel offer
                      </Button>
                    )}
                  </div>
                  <div className="mt-3">
                    <LiveLocation
                      ambulanceId={selected.assigned_ambulance_id}
                      sceneLat={selected.lat}
                      sceneLng={selected.lng}
                    />
                  </div>
                </div>
              )}

              {!activeDispatch && selected.status === 'active' && isAmbulanceEligible && (
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-white/10">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold">Available responders (Select unit or auto-offer)</p>
                    <Button variant="ghost" onClick={() => void candidates.refetch()}><IoRefreshOutline /></Button>
                  </div>
                  <div className="mt-3 space-y-2">
                    {candidates.isLoading && <Skeleton className="h-16 w-full" />}
                    {!candidates.isLoading && candidates.data?.length === 0 && <p className="text-sm text-muted-foreground">No available ambulance is currently visible in the dispatch region.</p>}
                    {candidates.data?.slice(0, 6).map((c) => {
                      const eta = estimateEtaMinutes(c.distance_km != null ? Number(c.distance_km) : null);
                      return (
                        <div key={c.ambulance_id} className="rounded-xl border border-slate-200 p-3 dark:border-white/10">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-semibold">{c.vehicle_no}</p>
                              <p className="text-xs text-muted-foreground">{c.hospital_name ?? 'Independent unit'} · {c.ambulance_type}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold">
                                {c.distance_km != null ? `${Number(c.distance_km).toFixed(1)} km (~${eta} min)` : 'GPS unknown'}
                              </span>
                              <Button
                                size="sm"
                                variant="secondary"
                                loading={dispatchSpecific.isPending && dispatchSpecific.variables?.ambulanceId === c.ambulance_id}
                                onClick={() => dispatchSpecific.mutate({ emergencyId: selected.id, ambulanceId: c.ambulance_id })}
                              >
                                Dispatch Unit
                              </Button>
                            </div>
                          </div>
                          <p className="mt-1 text-[11px] text-muted-foreground">Last DB location {formatDateTime(c.location_updated_at)}</p>
                        </div>
                      );
                    })}
                  </div>
                  <Button className="mt-4 w-full" loading={dispatchNearest.isPending && dispatchNearest.variables === selected.id} onClick={() => dispatchNearest.mutate(selected.id)}>
                    <IoNavigateOutline className="mr-2" /> Offer nearest available ambulance
                  </Button>
                </div>
              )}

              {selected.status === 'arrived' && (
                <Button className="w-full" loading={statusAction.isPending} onClick={() => statusAction.mutate({ emergencyId: selected.id, status: 'resolved' })}>
                  <IoCheckmarkCircleOutline className="mr-2" /> Mark emergency resolved
                </Button>
              )}

              {(() => {
                const primaryType = selected.type === 'fire' ? 'fire' : selected.type === 'police' ? 'police' : null;
                const dispatches = agencyDispatches.data ?? [];
                const primaryCompleted = primaryType !== null && dispatches.some(
                  (row) => row.agency_type === primaryType && row.status === 'completed',
                );
                const hasInFlightAgency = dispatches.some((row) =>
                  ['offered', 'acknowledged', 'en_route', 'on_scene'].includes(row.status),
                );
                const ready = ['active', 'dispatched', 'on_scene'].includes(selected.status)
                  && !selected.assigned_ambulance_id
                  && primaryCompleted
                  && !hasInFlightAgency;
                return ready ? (
                  <Button
                    className="w-full"
                    loading={resolveNonAmbulance.isPending}
                    onClick={() => resolveNonAmbulance.mutate(selected.id)}
                  >
                    <IoCheckmarkCircleOutline className="mr-2" /> Resolve agency incident
                  </Button>
                ) : null;
              })()}

              {!activeDispatch && ['dispatched','on_scene','transporting'].includes(selected.status) && (
                <LiveLocation
                  ambulanceId={selected.assigned_ambulance_id}
                  sceneLat={selected.lat}
                  sceneLng={selected.lng}
                />
              )}
            </div>
          )}
        </Card>
      </div>
    </PageTransition>
  );
}
