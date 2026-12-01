import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Clock3, MapPin, ShieldCheck, Users } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import type { BloodBroadcast, BloodBroadcastResponse } from '@/types/bloodNetwork';
import { formatBroadcastRemaining } from '@/lib/bloodEligibility';
import { formatDateTime } from '@/lib/utils';

interface EmergencyBloodAlertModalProps {
  open: boolean;
  onClose: () => void;
  alerts: BloodBroadcast[];
  myResponses: BloodBroadcastResponse[];
  onRespond: (requestId: string) => void;
  onWithdraw: (responseId: string) => void;
  isResponding?: boolean;
  isWithdrawing?: boolean;
}

export function EmergencyBloodAlertModal({
  open,
  onClose,
  alerts,
  myResponses,
  onRespond,
  onWithdraw,
  isResponding = false,
  isWithdrawing = false,
}: EmergencyBloodAlertModalProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} title="Emergency Blood Broadcast Details" wide>
      <div className="space-y-4">
        <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          <AlertTriangle className="mr-1.5 inline h-4 w-4" aria-hidden="true" />
          Respond only if you can safely reach the hospital within the requested time window. Standard hospital blood screening remains mandatory.
        </div>

        {alerts.length === 0 && myResponses.length === 0 && (
          <p className="py-6 text-center text-sm text-slate-500">
            No active blood broadcasts right now.
          </p>
        )}

        {alerts.map((alert) => {
          const isEmergency = alert.broadcast_mode === 'emergency';
          const existingResponse = myResponses.find((r) => r.request_id === alert.request_id);
          const timeTarget = alert.needed_by ?? alert.broadcast_expires_at;

          return (
            <div
              key={alert.request_id}
              className={`rounded-2xl border p-4 ${
                isEmergency
                  ? 'border-red-300 bg-red-50/70 dark:border-red-900 dark:bg-red-950/20'
                  : 'border-slate-200 bg-surface dark:border-white/10 dark:bg-surface-dark-soft'
              }`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={isEmergency ? 'danger' : alert.urgency === 'high' ? 'warning' : 'info'}>
                      {isEmergency ? 'EMERGENCY' : 'URGENT REQUEST'}
                    </Badge>
                    <span className="text-base font-bold text-slate-900 dark:text-white">
                      {alert.blood_group} · {alert.units} unit{alert.units === 1 ? '' : 's'} needed
                    </span>
                    <Badge tone="warning">
                      <Clock3 className="mr-1 inline h-3 w-3" aria-hidden="true" />
                      {formatBroadcastRemaining(timeTarget, now)}
                    </Badge>
                  </div>

                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {alert.hospital_name}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        {alert.hospital_address ?? alert.hospital_city ?? 'Verified hospital'}
                        {alert.distance_km != null ? ` (${alert.distance_km} km away)` : ''}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        {alert.response_count}
                        {alert.donor_target_count ? `/${alert.donor_target_count}` : ''} donor response(s)
                      </span>
                    </p>
                  </div>

                  <div className="grid gap-2 rounded-xl bg-white/80 p-3 text-xs dark:bg-white/5 sm:grid-cols-2">
                    <div>
                      <span className="font-semibold text-slate-500 dark:text-slate-400">Emergency reason: </span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {alert.emergency_reason ?? 'Critical hospital transfusion requirement'}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-500 dark:text-slate-400">Time limit: </span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {alert.needed_by
                          ? `Needed by ${formatDateTime(alert.needed_by)}`
                          : `Expires ${formatDateTime(alert.broadcast_expires_at)}`}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                  {existingResponse ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={isWithdrawing}
                      onClick={() => onWithdraw(existingResponse.response_id)}
                    >
                      Withdraw response
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant={isEmergency ? 'danger' : 'primary'}
                      loading={isResponding}
                      onClick={() => onRespond(alert.request_id)}
                    >
                      <ShieldCheck className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      {isEmergency ? 'I can respond now' : 'I can help'}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {myResponses.length > 0 && (
          <div className="rounded-xl border border-slate-200 p-3.5 dark:border-white/10">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Your active commitment ({myResponses.length})
            </p>
            <div className="mt-2 space-y-2">
              {myResponses.map((resp) => (
                <div
                  key={resp.response_id}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <Badge tone={resp.status === 'confirmed' ? 'success' : 'info'}>
                      {resp.status}
                    </Badge>{' '}
                    <span className="font-semibold">{resp.hospital_name}</span> · {resp.blood_group}
                    {resp.emergency_reason ? ` · ${resp.emergency_reason}` : ''}
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={isWithdrawing}
                    onClick={() => onWithdraw(resp.response_id)}
                  >
                    Withdraw
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Link to="/app/blood-network" onClick={onClose}>
            <Button variant="secondary" size="sm">
              Open Blood Network
            </Button>
          </Link>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
