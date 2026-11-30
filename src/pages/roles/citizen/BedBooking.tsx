import { useMemo, useState } from "react";
import { PageHeader, EmptyState } from "@/components/ui/KpiCard";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { PageTransition } from "@/components/transitions/PageTransition";
import {
  useCancelBedRequest,
  useMyBedRequests,
  usePublicBedAvailability,
  useRequestBed,
} from "@/hooks/queries/useBedQueries";
import { useAuthStore } from "@/stores/authStore";
import type { BedAvailabilityRow } from "@/services/bed.service";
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
const label = (x: string) =>
  x
    .replace("cabin", "cabin / private")
    .replace(/(^|_)(\w)/g, (_, a, b) => a + b.toUpperCase());
export default function BedBooking() {
  const p = useAuthStore((s) => s.profile);
  const [city, setCity] = useState(p?.city || "");
  const av = usePublicBedAvailability(city);
  const req = useMyBedRequests();
  const send = useRequestBed();
  const cancel = useCancelBedRequest();
  const [hid, setHid] = useState(""),
    [cat, setCat] = useState("general"),
    [from, setFrom] = useState(""),
    [reason, setReason] = useState(""),
    [contact, setContact] = useState(p?.full_name || ""),
    [phone, setPhone] = useState(p?.phone || ""),
    [emergency, setEmergency] = useState(false);
  const hospitals = useMemo(() => {
    const m = new Map<
      string,
      BedAvailabilityRow & { rows: BedAvailabilityRow[] }
    >();
    for (const r of av.data ?? []) {
      const current = m.get(r.hospital_id);
      if (current) {
        current.rows.push(r);
      } else {
        m.set(r.hospital_id, { ...r, rows: [r] });
      }
    }
    return [...m.values()];
  }, [av.data]);
  const h = hospitals.find((x) => x.hospital_id === hid) || hospitals[0];
  const rows = useMemo(() => h?.rows ?? [], [h]);
  const availableCats = useMemo(
    () => cats.filter((c) => rows.some((r) => r.category === c && r.available_count > 0)),
    [rows],
  );
  const effectiveCat = availableCats.includes(cat) ? cat : (availableCats[0] ?? "");
  return (
    <PageTransition>
      <PageHeader
        title="Bed Booking"
        subtitle="Independent inpatient bed request — separate from doctor appointments."
      />
      <Card>
        <CardHeader
          title="Find a hospital bed"
          subtitle="Availability is live inventory. Hospital approval creates the reservation."
        />
        <div className="grid gap-4 p-5 md:grid-cols-2">
          <Input
            label="City"
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
          <Select
            label="Hospital"
            value={h?.hospital_id || ""}
            onChange={(e) => setHid(e.target.value)}
          >
            {hospitals.map((x) => (
              <option key={x.hospital_id} value={x.hospital_id}>
                {x.hospital_name}
              </option>
            ))}
          </Select>
          <Select
            label="Bed category"
            value={effectiveCat}
            onChange={(e) => setCat(e.target.value)}
          >
            {availableCats.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </Select>
          <Input
            label="Requested admission time"
            type="datetime-local"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <Input
            label="Contact person"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
          />
          <Input
            label="Contact phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <textarea
            className="rounded-xl border p-3 md:col-span-2"
            rows={4}
            placeholder="Admission reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <label className="flex gap-2 text-sm md:col-span-2">
            <input
              type="checkbox"
              checked={emergency}
              onChange={(e) => setEmergency(e.target.checked)}
            />{" "}
            Emergency request (does not bypass clinical/hospital approval)
          </label>
          <Button
            className="md:col-span-2"
            disabled={
              !h || !effectiveCat || !from || !reason.trim() || !contact.trim() || !phone.trim()
            }
            loading={send.isPending}
            onClick={() => {
              if (!h || !effectiveCat) return;
              send.mutate({
                hospital_id: h.hospital_id,
                category: effectiveCat,
                requested_from: new Date(from).toISOString(),
                is_emergency: emergency,
                reason,
                contact_name: contact,
                contact_phone: phone,
              });
            }}
          >
            Submit bed request
          </Button>
        </div>
      </Card>
      <Card className="mt-6">
        <CardHeader title="My bed requests" />
        {(req.data || []).length === 0 ? (
          <EmptyState title="No bed requests yet" />
        ) : (
          (req.data || []).map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between border-b p-5"
            >
              <div>
                <b>{r.hospital?.name}</b>
                <p className="text-sm text-slate-500">
                  {label(r.category)} · {r.reason}
                </p>
              </div>
              <div className="flex gap-2">
                <Badge>{r.status}</Badge>
                {["requested", "reviewing", "approved"].includes(r.status) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => cancel.mutate(r.id)}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </div>
          ))
        )}
      </Card>
    </PageTransition>
  );
}
