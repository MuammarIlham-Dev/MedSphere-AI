import { useMemo, useState } from "react";
import { PageHeader, KpiCard, EmptyState } from "@/components/ui/KpiCard";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { PageTransition } from "@/components/transitions/PageTransition";
import { useAuthStore } from "@/stores/authStore";
import { useUiStore } from "@/stores/uiStore";
import { useMyHospital } from "@/hooks/queries/useHospitalQueries";
import {
  useHospitalAdmissions,
  useHospitalBedRequests,
  useHospitalBeds,
  useHospitalBedReservations,
  useCreateHospitalBed,
  useApproveBedRequest,
  useAdmitBedReservation,
  useDischargeAdmission,
  useSetHospitalBedStatus,
} from "@/hooks/queries/useBedQueries";

const cats = [
  "general",
  "cabin",
  "icu",
  "hdu",
  "emergency",
  "maternity",
  "pediatric",
  "isolation",
  "other",
];

const bedTone = (status: string) => {
  if (status === "available") return "success" as const;
  if (status === "reserved") return "warning" as const;
  if (status === "occupied") return "info" as const;
  if (status === "cleaning") return "brand" as const;
  return "danger" as const;
};

export default function BedManagement() {
  const p = useAuthStore((s) => s.profile);
  const toast = useUiStore((s) => s.toast);
  const { data: h } = useMyHospital(p?.id);
  const beds = useHospitalBeds(h?.id),
    rs = useHospitalBedRequests(h?.id),
    res = useHospitalBedReservations(h?.id),
    ad = useHospitalAdmissions(h?.id);
  const add = useCreateHospitalBed(),
    approve = useApproveBedRequest(h?.id),
    admit = useAdmitBedReservation(h?.id),
    discharge = useDischargeAdmission(h?.id),
    setBedStatus = useSetHospitalBedStatus(h?.id);
  const [ward, setWard] = useState(""),
    [num, setNum] = useState(""),
    [cat, setCat] = useState("general");

  const counts = useMemo(() => {
    const b = beds.data || [];
    return [
      b.filter((x) => x.status !== "blocked").length,
      b.filter((x) => x.status === "available").length,
      b.filter((x) => x.status === "reserved").length,
      b.filter((x) => x.status === "occupied").length,
      b.filter((x) => x.status === "cleaning").length,
    ];
  }, [beds.data]);

  const map = new Map((res.data || []).map((x) => [x.request_id, x]));
  if (!h) return <EmptyState title="Hospital profile not found" />;

  const updateBedHousekeeping = (
    bedId: string,
    status: "available" | "cleaning" | "maintenance" | "blocked",
    label: string,
  ) => {
    setBedStatus.mutate(
      { bedId, status },
      {
        onSuccess: () => toast("success", `${label} updated to ${status}`),
        onError: (e) => toast("error", e instanceof Error ? e.message : "Unable to update bed status"),
      },
    );
  };

  return (
    <PageTransition>
      <PageHeader
        title="Bed Management"
        subtitle="Live bed inventory, independent admission requests, housekeeping turnover and inpatient occupancy"
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {["Operational", "Available", "Reserved", "Occupied", "Cleaning"].map((x, i) => (
          <KpiCard key={x} label={x + " beds"} value={counts[i] ?? 0} />
        ))}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Add bed" />
          <form
            className="space-y-3 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!ward.trim() || !num.trim()) return;
              add.mutate(
                {
                  hospital_id: h.id,
                  ward_name: ward.trim(),
                  bed_number: num.trim(),
                  category: cat,
                  citizen_visible: true,
                  citizen_requestable: cat !== "isolation",
                  emergency_only: cat === "emergency",
                },
                {
                  onSuccess: () => {
                    setWard("");
                    setNum("");
                    toast("success", "Bed added to hospital inventory");
                  },
                  onError: (err) => toast("error", err instanceof Error ? err.message : "Could not add bed"),
                },
              );
            }}
          >
            <Input
              label="Ward / unit"
              value={ward}
              onChange={(e) => setWard(e.target.value)}
              required
            />
            <Input
              label="Bed number"
              value={num}
              onChange={(e) => setNum(e.target.value)}
              required
            />
            <Select
              label="Category"
              value={cat}
              onChange={(e) => setCat(e.target.value)}
            >
              {cats.map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </Select>
            <Button
              type="submit"
              disabled={!ward.trim() || !num.trim()}
              loading={add.isPending}
            >
              Add bed
            </Button>
          </form>
        </Card>
        <Card>
          <CardHeader title="Inventory & Housekeeping" subtitle="Turn over cleaning/maintenance beds to available in one click." />
          <div className="max-h-96 divide-y divide-slate-100 overflow-auto dark:divide-white/5">
            {(beds.data || []).map((b) => {
              const bedLabel = `${b.ward_name} · ${b.bed_number}`;
              const isLocked = b.status === "occupied" || b.status === "reserved";
              return (
                <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <div>
                    <span className="font-medium text-slate-900 dark:text-white">{bedLabel}</span>
                    <small className="ml-2 capitalize text-slate-500">{b.category}</small>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={bedTone(b.status)}>{b.status}</Badge>
                    {b.status === "cleaning" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="success"
                        loading={setBedStatus.isPending && setBedStatus.variables?.bedId === b.id}
                        aria-label={`Mark Clean / Available for ${bedLabel}`}
                        onClick={() => updateBedHousekeeping(b.id, "available", bedLabel)}
                      >
                        Mark Clean / Available
                      </Button>
                    )}
                    {!isLocked && b.status !== "cleaning" && b.status !== "available" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="success"
                        loading={setBedStatus.isPending && setBedStatus.variables?.bedId === b.id}
                        aria-label={`Mark Clean / Available for ${bedLabel}`}
                        onClick={() => updateBedHousekeeping(b.id, "available", bedLabel)}
                      >
                        Mark Clean / Available
                      </Button>
                    )}
                    {!isLocked && b.status !== "cleaning" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        loading={setBedStatus.isPending && setBedStatus.variables?.bedId === b.id}
                        aria-label={`Set ${bedLabel} to cleaning`}
                        onClick={() => updateBedHousekeeping(b.id, "cleaning", bedLabel)}
                      >
                        Cleaning
                      </Button>
                    )}
                    {!isLocked && b.status !== "maintenance" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        loading={setBedStatus.isPending && setBedStatus.variables?.bedId === b.id}
                        aria-label={`Set ${bedLabel} to maintenance`}
                        onClick={() => updateBedHousekeeping(b.id, "maintenance", bedLabel)}
                      >
                        Maintenance
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
            {(beds.data || []).length === 0 && <EmptyState title="No beds configured yet" />}
          </div>
        </Card>
      </div>
      <Card className="mt-6">
        <CardHeader
          title="Bed requests"
          subtitle="Approve only when the hospital can actually reserve a matching bed"
        />
        {(rs.data || []).map((r) => (
          <div
            key={r.id}
            className="flex flex-col gap-2 border-b p-5 sm:flex-row sm:justify-between"
          >
            <div>
              <b>{r.patient_name_snapshot}</b>
              <p className="text-sm text-slate-500">
                {r.category} · {r.reason}
              </p>
            </div>
            <div className="flex gap-2">
              {["requested", "reviewing"].includes(r.status) && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => approve.mutate({ requestId: r.id })}
                >
                  Approve & reserve
                </Button>
              )}
              {r.status === "approved" &&
                (() => {
                  const reservation = map.get(r.id);
                  return reservation?.status === "reserved" ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => admit.mutate(reservation.id)}
                    >
                      Admit
                    </Button>
                  ) : null;
                })()}
            </div>
          </div>
        ))}
        {(rs.data || []).length === 0 && <EmptyState title="No bed requests" />}
      </Card>
      <Card className="mt-6">
        <CardHeader title="Active admissions" />
        {(ad.data || [])
          .filter((x) => x.status === "admitted")
          .map((a) => (
            <div key={a.id} className="flex justify-between border-b p-5">
              <div>
                <b>{a.patient_name_snapshot}</b>
                <p className="text-sm text-slate-500">{a.admission_reason}</p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => discharge.mutate({ admissionId: a.id })}
              >
                Discharge & move bed to cleaning
              </Button>
            </div>
          ))}
        {(ad.data || []).filter((x) => x.status === "admitted").length ===
          0 && <EmptyState title="No active admissions" />}
      </Card>
    </PageTransition>
  );
}
