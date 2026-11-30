import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import {
  IoDocumentTextOutline,
  IoMedkitOutline,
  IoCalendarOutline,
  IoFlaskOutline,
  IoPulseOutline,
  IoWarningOutline,
  IoPrintOutline,
  IoShareSocialOutline,
  IoAttachOutline,
} from "react-icons/io5";
import { useUiStore } from "@/stores/uiStore";
import { AiTimelineSummarizer } from "@/components/intelligence/AiTimelineSummarizer";
import { ehrService } from "@/services/ehr.service";
import { LabResultView } from "@/components/laboratory/LabResultView";
import { parseStructuredLabResult } from "@/types/laboratory";
import { formatDateTime } from "@/lib/utils";
import { supabase } from "@/lib/supabase";
import { unwrap } from "@/lib/api";
import {
  evaluatePrescriptionSafety,
  openPrintablePrescriptionWindow,
} from "@/lib/clinicalSafety";
import {
  SPECIALTIES,
  URGENCY_LEVELS,
  type ClinicalReferral,
  type PrescriptionSubstitution,
  type Urgency,
} from "@/types";

interface PatientEhrModalProps {
  open: boolean;
  onClose: () => void;
  patientId: string;
  patientName: string;
  appointmentId: string;
}
interface DraftPrescriptionItem {
  medicine_id: string;
  medicine_name: string;
  dosage: string;
  frequency: string;
  duration_days: number;
  instructions: string;
}
interface PatientSubstitutionRow extends PrescriptionSubstitution {
  suggested_medicine?: { name?: string | null; generic_name?: string | null } | null;
  pharmacy?: { name?: string | null } | null;
}

const VITAL_LABELS: Record<string, string> = {
  temperature_c: "Temp °C",
  heart_rate_bpm: "Heart rate",
  respiratory_rate_bpm: "Respiratory rate",
  systolic_bp_mmhg: "Systolic BP",
  diastolic_bp_mmhg: "Diastolic BP",
  oxygen_saturation_pct: "SpO₂ %",
  weight_kg: "Weight kg",
};

export function PatientEhrModal({
  open,
  onClose,
  patientId,
  patientName,
  appointmentId,
}: PatientEhrModalProps) {
  const [tab, setTab] = useState<
    "overview" | "encounter" | "labs" | "prescriptions"
  >("overview");
  const [title, setTitle] = useState("Clinical encounter"),
    [diagnosis, setDiagnosis] = useState(""),
    [notes, setNotes] = useState("");
  const [subjective, setSubjective] = useState(""),
    [objective, setObjective] = useState(""),
    [assessment, setAssessment] = useState(""),
    [carePlan, setCarePlan] = useState("");
  const [followUpAt, setFollowUpAt] = useState(""),
    [followUpInstructions, setFollowUpInstructions] = useState("");
  const [vitals, setVitals] = useState<Record<string, string>>({}),
    [rxNotes, setRxNotes] = useState(""),
    [overrideJustification, setOverrideJustification] = useState(""),
    [items, setItems] = useState<DraftPrescriptionItem[]>([]);
  const [medQuery, setMedQuery] = useState(""),
    [selectedMed, setSelectedMed] = useState<{
      id: string;
      name: string;
    } | null>(null),
    [dosage, setDosage] = useState(""),
    [frequency, setFrequency] = useState(""),
    [duration, setDuration] = useState("7"),
    [instructions, setInstructions] = useState("");
  const [labId, setLabId] = useState(""),
    [priority, setPriority] = useState("standard"),
    [selectedTests, setSelectedTests] = useState<string[]>([]);
  const [referralSpecialty, setReferralSpecialty] = useState<string>(SPECIALTIES[0]);
  const [referralUrgency, setReferralUrgency] = useState<Urgency>("standard");
  const [referralSummary, setReferralSummary] = useState("");
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);
  const toast = useUiStore((s) => s.toast),
    qc = useQueryClient();

  const context = useQuery({
    queryKey: ["encounter-context", appointmentId],
    queryFn: () => ehrService.encounterContext(appointmentId),
    enabled: open,
  });
  const safetyProfile = useQuery({
    queryKey: ["encounter-safety-profile", appointmentId],
    queryFn: () => ehrService.encounterSafetyProfile(appointmentId),
    enabled: open,
  });
  const records = useQuery({
    queryKey: ["ehr", patientId],
    queryFn: () => ehrService.records(patientId),
    enabled: open,
  });
  const reports = useQuery({
    queryKey: ["ehr-labs", patientId],
    queryFn: () => ehrService.labReports(patientId),
    enabled: open && tab === "labs",
  });
  const prescriptions = useQuery({
    queryKey: ["ehr-rx", patientId],
    queryFn: () => ehrService.prescriptions(patientId),
    enabled: open,
  });
  const referrals = useQuery({
    queryKey: ["ehr-referrals", patientId],
    queryFn: () =>
      unwrap<ClinicalReferral[]>(
        supabase
          .from("clinical_referrals")
          .select("*")
          .eq("patient_id", patientId)
          .order("created_at", { ascending: false })
          .limit(20),
      ),
    enabled: open,
  });
  const substitutions = useQuery({
    queryKey: ["ehr-substitutions", patientId],
    queryFn: async () => {
      const rows = await unwrap<Array<PatientSubstitutionRow & {
        suggested_medicine: PatientSubstitutionRow["suggested_medicine"] | Array<PatientSubstitutionRow["suggested_medicine"]>;
        pharmacy: PatientSubstitutionRow["pharmacy"] | Array<PatientSubstitutionRow["pharmacy"]>;
      }>>(
        supabase
          .from("prescription_substitutions")
          .select("*, suggested_medicine:suggested_medicine_id(name, generic_name), pharmacy:pharmacy_id(name)")
          .eq("patient_id", patientId)
          .order("created_at", { ascending: false })
          .limit(20),
      );
      return rows.map((row) => ({
        ...row,
        suggested_medicine: Array.isArray(row.suggested_medicine)
          ? (row.suggested_medicine[0] ?? null)
          : row.suggested_medicine,
        pharmacy: Array.isArray(row.pharmacy) ? (row.pharmacy[0] ?? null) : row.pharmacy,
      }));
    },
    enabled: open && tab === "prescriptions",
  });
  const meds = useQuery({
    queryKey: ["medicines", medQuery],
    queryFn: () => ehrService.searchMedicines(medQuery),
    enabled: medQuery.length > 2,
  });
  const tests = useQuery({
    queryKey: ["clinical-lab-tests"],
    queryFn: ehrService.labTests,
    enabled: open && tab === "encounter",
  });
  const labs = useQuery({
    queryKey: ["clinical-laboratories"],
    queryFn: ehrService.laboratories,
    enabled: open && tab === "encounter",
  });
  const canWrite =
    context.data?.appointment_status === "checked_in" ||
    context.data?.appointment_status === "in_progress";

  const save = useMutation({
    mutationFn: ehrService.recordConsultation,
    onSuccess: () => {
      toast("success", "Clinical encounter saved");
      setOverrideJustification("");
      void qc.invalidateQueries({ queryKey: ["ehr", patientId] });
      void qc.invalidateQueries({ queryKey: ["ehr-rx", patientId] });
      void qc.invalidateQueries({ queryKey: ["appointments"] });
      setTab("overview");
    },
    onError: (e) =>
      toast(
        "error",
        e instanceof Error ? e.message : "Could not save encounter",
      ),
  });
  const order = useMutation({
    mutationFn: ehrService.createLabOrder,
    onSuccess: () => {
      toast("success", "Laboratory order created");
      setSelectedTests([]);
    },
    onError: (e) =>
      toast(
        "error",
        e instanceof Error ? e.message : "Could not create lab order",
      ),
  });
  const issueReferral = useMutation({
    mutationFn: () =>
      unwrap<ClinicalReferral>(
        supabase.rpc("create_clinical_referral", {
          p_appointment_id: appointmentId,
          p_target_specialty: referralSpecialty,
          p_target_doctor_id: null,
          p_urgency: referralUrgency,
          p_clinical_summary: referralSummary.trim(),
        }),
      ),
    onSuccess: () => {
      toast("success", `Specialist referral issued to ${referralSpecialty}`);
      setReferralSummary("");
      void qc.invalidateQueries({ queryKey: ["ehr-referrals", patientId] });
    },
    onError: (e) =>
      toast(
        "error",
        e instanceof Error ? e.message : "Could not issue referral",
      ),
  });
  const respondSubstitution = useMutation({
    mutationFn: ({ subId, approve, note }: { subId: string; approve: boolean; note?: string }) =>
      unwrap<PrescriptionSubstitution>(
        supabase.rpc("respond_prescription_substitution", {
          p_sub_id: subId,
          p_approve: approve,
          p_note: note ?? null,
        }),
      ),
    onSuccess: (_data, vars) => {
      toast("success", vars.approve ? "Generic substitution approved" : "Generic substitution declined");
      void qc.invalidateQueries({ queryKey: ["ehr-substitutions", patientId] });
      void qc.invalidateQueries({ queryKey: ["ehr-rx", patientId] });
    },
    onError: (e) =>
      toast("error", e instanceof Error ? e.message : "Unable to respond to substitution"),
  });

  const vitalPayload = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(vitals)
          .filter(([, v]) => v.trim() !== "")
          .map(([k, v]) => [k, Number(v)]),
      ),
    [vitals],
  );
  const allergyRecords = useMemo(
    () => (records.data ?? []).filter((r) => r.type === "allergy"),
    [records.data],
  );
  const documentRecords = useMemo(
    () => (records.data ?? []).filter((r) => (r.attachments?.length ?? 0) > 0),
    [records.data],
  );
  const timeline = (records.data ?? []).map((r) => ({
    date: r.created_at,
    type: r.title,
    notes: [r.diagnosis, r.notes].filter(Boolean).join(" — "),
  }));

  const activeMedsList = useMemo(() => {
    const names: Array<{ name: string; genericName?: string | null }> = [];
    for (const rx of prescriptions.data ?? []) {
      const rxStatus = (rx as { status?: string }).status;
      if (rxStatus && rxStatus !== "active") continue;
      for (const item of rx.prescription_items ?? []) {
        const medName = item.medicines?.name;
        const generic = (item.medicines as { generic_name?: string | null } | null)?.generic_name;
        if (medName) names.push({ name: medName, genericName: generic ?? null });
      }
    }
    return names;
  }, [prescriptions.data]);

  const safetyReport = useMemo(() => {
    const combinedAllergies = Array.from(
      new Set([
        ...(safetyProfile.data?.allergies ?? []),
        ...allergyRecords.map((r) => [r.title, r.notes].filter(Boolean).join(" ")),
      ]),
    );
    const combinedConditions = Array.from(
      new Set([
        ...(safetyProfile.data?.chronic_conditions ?? []),
        ...(diagnosis.trim() ? [diagnosis.trim()] : []),
      ]),
    );
    return evaluatePrescriptionSafety({
      allergies: combinedAllergies,
      conditions: combinedConditions,
      activeMeds: activeMedsList,
      draftedMeds: items.map((x) => ({ name: x.medicine_name })),
    });
  }, [
    safetyProfile.data?.allergies,
    safetyProfile.data?.chronic_conditions,
    allergyRecords,
    diagnosis,
    activeMedsList,
    items,
  ]);

  const openPatientAttachment = async (fileId: string) => {
    setOpeningDocId(fileId);
    const popup = window.open("about:blank", "_blank", "noopener,noreferrer");
    try {
      const url = await ehrService.openPatientDocument(fileId);
      if (popup) popup.location.href = url;
      else window.location.assign(url);
    } catch (e) {
      popup?.close();
      toast(
        "error",
        e instanceof Error ? e.message : "Could not open patient document",
      );
    } finally {
      setOpeningDocId(null);
    }
  };

  const buildStructuredSoapTemplate = () => {
    const vitalStrings = Object.entries(vitals)
      .filter(([, val]) => val.trim() !== "")
      .map(([k, val]) => `${VITAL_LABELS[k] ?? k}: ${val.trim()}`);
    const knownAllergies = safetyProfile.data?.allergies?.join(", ") || "NKDA documented";
    const knownConds = safetyProfile.data?.chronic_conditions?.join(", ") || "None documented";

    if (!subjective.trim()) {
      const chief = context.data?.reason?.trim() || "Follow-up / clinical evaluation";
      setSubjective(
        `Chief complaint: ${chief}.\nKnown allergies: ${knownAllergies}.\nPMH / Chronic conditions: ${knownConds}.`,
      );
    }
    if (!objective.trim()) {
      setObjective(
        vitalStrings.length > 0
          ? `Vitals: ${vitalStrings.join(" | ")}.\nPhysical exam: Alert, oriented; focused system exam documented.`
          : "Vitals: Pending measurement.\nPhysical exam: Alert, oriented; focused system exam documented.",
      );
    }
    if (!assessment.trim()) {
      const dx = diagnosis.trim() || "Working diagnosis pending clinical confirmation";
      const cdsNote =
        safetyReport.alerts.length > 0
          ? ` (${safetyReport.alerts.length} CDS safety alert(s) reviewed)`
          : "";
      setAssessment(`Primary assessment: ${dx}${cdsNote}.`);
    }
    if (!carePlan.trim()) {
      const planParts: string[] = [];
      if (items.length > 0) {
        planParts.push(
          `Medications: ${items.map((i) => `${i.medicine_name} ${i.dosage} ${i.frequency} x ${i.duration_days}d`).join("; ")}.`,
        );
      }
      if (selectedTests.length > 0) {
        planParts.push(`Diagnostics: ${selectedTests.length} laboratory test(s) ordered.`);
      }
      if (followUpInstructions.trim()) {
        planParts.push(`Follow-up: ${followUpInstructions.trim()}`);
      } else {
        planParts.push("Follow-up: Return promptly if symptoms worsen or red-flag signs develop.");
      }
      setCarePlan(planParts.join("\n"));
    }
    toast("info", "Structured SOAP template populated from entered vitals & clinical context");
  };

  const addMedicine = () => {
    if (!selectedMed || !dosage || !frequency) return;
    setItems((x) => [
      ...x,
      {
        medicine_id: selectedMed.id,
        medicine_name: selectedMed.name,
        dosage,
        frequency,
        duration_days: Math.max(1, Number(duration) || 7),
        instructions,
      },
    ]);
    setSelectedMed(null);
    setMedQuery("");
    setDosage("");
    setFrequency("");
    setDuration("7");
    setInstructions("");
  };

  const saveEncounter = () => {
    if (!canWrite)
      return toast(
        "error",
        "Move the appointment to checked-in or in-progress first",
      );
    if (
      !diagnosis.trim() &&
      !assessment.trim() &&
      !notes.trim() &&
      !carePlan.trim() &&
      !items.length
    )
      return toast(
        "error",
        "Add clinical assessment, diagnosis, notes, care plan, or prescription",
      );
    if (items.length > 0 && safetyReport.hasHighSeverity && !overrideJustification.trim()) {
      return toast(
        "error",
        "High-severity clinical safety alert detected: enter an override justification note before saving",
      );
    }

    const finalRxNotes =
      items.length > 0 && safetyReport.hasHighSeverity && overrideJustification.trim()
        ? [
            rxNotes.trim(),
            `[CDS Override Justification: ${overrideJustification.trim()}]`,
          ]
            .filter(Boolean)
            .join("\n")
        : rxNotes;

    save.mutate({
      appointmentId,
      title,
      diagnosis,
      notes,
      prescriptionNotes: finalRxNotes,
      prescriptionItems: items.map(
        ({ medicine_id, dosage, frequency, duration_days, instructions }) => ({
          medicine_id,
          dosage,
          frequency,
          duration_days,
          instructions,
        }),
      ),
      vitals: vitalPayload,
      subjectiveNotes: subjective,
      objectiveNotes: objective,
      assessmentNotes: assessment,
      carePlan,
      followUpAt: followUpAt ? new Date(followUpAt).toISOString() : null,
      followUpInstructions,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={"Clinical EHR · " + patientName}
      wide
    >
      <div className="mb-4 rounded-xl border border-border bg-surface-muted p-4 dark:bg-surface-dark-muted">
        <div className="flex flex-wrap gap-2">
          <Badge tone={canWrite ? "success" : "neutral"}>
            {context.data?.appointment_status?.replace("_", " ") ??
              "Loading encounter"}
          </Badge>
          {context.data?.consultation_type && (
            <Badge tone="brand">{context.data.consultation_type}</Badge>
          )}
        </div>
        <div className="mt-2 grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
          <span>DHI: {context.data?.digital_health_id ?? "—"}</span>
          <span>Blood group: {context.data?.blood_group ?? "—"}</span>
          <span>DOB: {context.data?.dob ?? "—"}</span>
          <span>Reason: {context.data?.reason ?? "—"}</span>
        </div>
        {((safetyProfile.data?.allergies?.length ?? 0) > 0 || (safetyProfile.data?.chronic_conditions?.length ?? 0) > 0) && (
          <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-200/70 pt-2.5 dark:border-white/10">
            {(safetyProfile.data?.allergies ?? []).map((allergy) => (
              <Badge key={allergy} tone="danger">Allergy: {allergy}</Badge>
            ))}
            {(safetyProfile.data?.chronic_conditions ?? []).map((cond) => (
              <Badge key={cond} tone="warning">Condition: {cond}</Badge>
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2 border-b border-border pb-4">
        <Button
          size="sm"
          variant={tab === "overview" ? "primary" : "secondary"}
          onClick={() => setTab("overview")}
        >
          <IoCalendarOutline />
          History
        </Button>
        <Button
          size="sm"
          variant={tab === "encounter" ? "primary" : "secondary"}
          onClick={() => setTab("encounter")}
        >
          <IoMedkitOutline />
          Encounter
        </Button>
        <Button
          size="sm"
          variant={tab === "labs" ? "primary" : "secondary"}
          onClick={() => setTab("labs")}
        >
          <IoFlaskOutline />
          Lab Reports
        </Button>
        <Button
          size="sm"
          variant={tab === "prescriptions" ? "primary" : "secondary"}
          onClick={() => setTab("prescriptions")}
        >
          <IoDocumentTextOutline />
          Prescriptions
        </Button>
      </div>
      <div className="mt-4 max-h-[65vh] overflow-y-auto pr-1">
        {tab === "overview" && (
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-5">
              <section>
                <h3 className="mb-2 font-semibold">Known allergies / alerts</h3>
                {allergyRecords.length ? (
                  <div className="space-y-2">
                    {allergyRecords.map((r) => (
                      <div
                        key={r.id}
                        className="rounded-xl border border-danger/20 bg-danger/5 p-3 text-sm"
                      >
                        <b>{r.title}</b>
                        <p>{r.notes}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-slate-400">
                    No allergy record is present in the accessible EHR.
                  </p>
                )}
              </section>

              {documentRecords.length > 0 && (
                <section>
                  <h3 className="mb-2 flex items-center gap-1.5 font-semibold">
                    <IoAttachOutline /> Patient-uploaded documents
                  </h3>
                  <div className="space-y-2">
                    {documentRecords.map((r) => (
                      <div
                        key={`doc-${r.id}`}
                        className="rounded-xl border border-brand-200/70 bg-brand-50/40 p-3 text-sm dark:border-brand-900/50 dark:bg-brand-950/20"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <b>{r.title}</b>
                            <p className="text-xs text-slate-500">
                              {r.type} · {formatDateTime(r.created_at)}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(r.attachments ?? []).map((fileId, idx) => (
                              <Button
                                key={fileId}
                                size="sm"
                                variant="secondary"
                                loading={openingDocId === fileId}
                                onClick={() => void openPatientAttachment(fileId)}
                              >
                                {(r.attachments?.length ?? 0) > 1
                                  ? `Open Attachment ${idx + 1}`
                                  : "Open Attachment"}
                              </Button>
                            ))}
                          </div>
                        </div>
                        {r.notes && <p className="mt-1 text-xs text-slate-500">{r.notes}</p>}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section>
                <h3 className="mb-2 font-semibold">Recent clinical history</h3>
                {(records.data ?? []).slice(0, 10).map((r) => (
                  <div
                    key={r.id}
                    className="mb-2 rounded-xl border border-border p-3 text-sm"
                  >
                    <div className="flex justify-between gap-2">
                      <b>{r.title}</b>
                      <span className="text-xs text-slate-400">
                        {formatDateTime(r.created_at)}
                      </span>
                    </div>
                    {r.diagnosis && <p>{r.diagnosis}</p>}
                    {r.notes && <p className="text-slate-500">{r.notes}</p>}
                    {(r.attachments?.length ?? 0) > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(r.attachments ?? []).map((fileId, idx) => (
                          <Button
                            key={fileId}
                            size="sm"
                            variant="secondary"
                            loading={openingDocId === fileId}
                            onClick={() => void openPatientAttachment(fileId)}
                          >
                            <IoAttachOutline />
                            {(r.attachments?.length ?? 0) > 1
                              ? `Open Attachment ${idx + 1}`
                              : "Open Attachment"}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </section>
            </div>
            <AiTimelineSummarizer records={timeline} />
          </div>
        )}
        {tab === "encounter" && (
          <div className="space-y-5">
            {!canWrite && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                Read-only: start the clinical encounter before documenting care.
              </div>
            )}
            <section className="rounded-xl border border-border p-4">
              <div className="mb-3 flex items-center gap-2">
                <IoPulseOutline />
                <h3 className="font-semibold">Vitals</h3>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  "temperature_c",
                  "heart_rate_bpm",
                  "respiratory_rate_bpm",
                  "systolic_bp_mmhg",
                  "diastolic_bp_mmhg",
                  "oxygen_saturation_pct",
                  "weight_kg",
                ].map((k) => (
                  <Input
                    key={k}
                    label={VITAL_LABELS[k]}
                    type="number"
                    step="any"
                    value={vitals[k] ?? ""}
                    onChange={(e) =>
                      setVitals((v) => ({ ...v, [k]: e.target.value }))
                    }
                  />
                ))}
              </div>
            </section>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-200/70 bg-brand-50/40 px-4 py-3 dark:border-brand-900/40 dark:bg-brand-950/20">
              <div>
                <p className="text-sm font-semibold">Structured SOAP Template Builder</p>
                <p className="text-xs text-slate-500">
                  Pre-fills empty S/O/A/P fields from entered vitals, allergies, diagnosis, and drafted orders.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={buildStructuredSoapTemplate}
              >
                Generate Structured SOAP Template
              </Button>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <Input
                label="Encounter title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <Input
                label="Diagnosis / working diagnosis"
                value={diagnosis}
                onChange={(e) => setDiagnosis(e.target.value)}
              />
            </div>
            {[
              ["Subjective / history", subjective, setSubjective],
              ["Objective / examination", objective, setObjective],
              ["Assessment / clinical reasoning", assessment, setAssessment],
              ["Care plan", carePlan, setCarePlan],
              ["General clinical notes", notes, setNotes],
            ].map(([label, value, setter]) => (
              <label key={String(label)} className="block text-sm font-medium">
                {String(label)}
                <textarea
                  className="mt-1 min-h-20 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm dark:bg-slate-900"
                  value={String(value)}
                  onChange={(e) =>
                    (setter as (v: string) => void)(e.target.value)
                  }
                />
              </label>
            ))}
            <section className="rounded-xl border border-border p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Prescription &amp; Clinical Drug Safety</h3>
                {items.length > 0 && (
                  <Badge tone={safetyReport.hasHighSeverity ? "danger" : safetyReport.hasModerateSeverity ? "warning" : "success"}>
                    {safetyReport.alerts.length === 0
                      ? "CDS Clear"
                      : `${safetyReport.alerts.length} CDS Alert${safetyReport.alerts.length === 1 ? "" : "s"}`}
                  </Badge>
                )}
              </div>
              {(safetyProfile.data?.allergies ?? []).length > 0 && (
                <div className="mb-3 rounded-xl border border-red-200 bg-red-50/60 p-3 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">
                  <p className="font-semibold">
                    Documented allergies: {safetyProfile.data?.allergies.join(", ")}
                  </p>
                </div>
              )}

              {safetyReport.alerts.length > 0 && (
                <div className="mb-4 space-y-2" role="region" aria-label="Clinical safety alerts">
                  {safetyReport.alerts.map((alert) => (
                    <div
                      key={alert.id}
                      className={
                        alert.severity === "high"
                          ? "rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-900 dark:border-red-800 dark:bg-red-950/50 dark:text-red-100"
                          : "rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
                      }
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <IoWarningOutline className="h-4 w-4 shrink-0" />
                        <Badge tone={alert.severity === "high" ? "danger" : "warning"}>
                          {alert.severity.toUpperCase()} · {alert.category.toUpperCase()}
                        </Badge>
                        <span className="font-semibold">{alert.title}</span>
                      </div>
                      <p className="mt-1">{alert.detail}</p>
                    </div>
                  ))}
                  {safetyReport.hasHighSeverity && (
                    <div className="rounded-xl border border-red-400 bg-red-50/90 p-3 dark:border-red-700 dark:bg-red-950/60">
                      <Input
                        label="High-severity CDS override justification (required to prescribe)"
                        value={overrideJustification}
                        onChange={(e) => setOverrideJustification(e.target.value)}
                        placeholder="Document clinical rationale (e.g., specialist clearance, desensitization, close monitoring)"
                      />
                    </div>
                  )}
                </div>
              )}

              {items.map((x, i) => (
                <div
                  key={i}
                  className="mb-2 flex justify-between rounded-lg bg-surface-muted p-3 text-sm"
                >
                  <span>
                    <b>{x.medicine_name}</b> · {x.dosage} · {x.frequency} ·{" "}
                    {x.duration_days} days
                  </span>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setItems((a) => a.filter((_, j) => j !== i))}
                  >
                    Remove
                  </Button>
                </div>
              ))}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="relative">
                  <Input
                    label="Medicine"
                    value={medQuery}
                    onChange={(e) => setMedQuery(e.target.value)}
                  />
                  {medQuery.length > 2 && !selectedMed && (
                    <div className="absolute z-10 mt-1 max-h-40 w-full overflow-y-auto rounded-xl border bg-white dark:bg-slate-800">
                      {(meds.data ?? []).map((m) => (
                        <button
                          type="button"
                          className="block w-full p-2 text-left text-sm"
                          key={m.id}
                          onClick={() => {
                            setSelectedMed(m);
                            setMedQuery(m.name);
                          }}
                        >
                          {m.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <Input
                  label="Dosage"
                  value={dosage}
                  onChange={(e) => setDosage(e.target.value)}
                />
                <Input
                  label="Frequency"
                  value={frequency}
                  onChange={(e) => setFrequency(e.target.value)}
                />
                <Input
                  label="Duration days"
                  type="number"
                  min="1"
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                />
                <Input
                  label="Instructions"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                variant="secondary"
                className="mt-3"
                onClick={addMedicine}
                disabled={!selectedMed || !dosage || !frequency}
              >
                Add medicine
              </Button>
              <textarea
                className="mt-3 min-h-16 w-full rounded-xl border border-border p-2 text-sm"
                value={rxNotes}
                onChange={(e) => setRxNotes(e.target.value)}
                placeholder="Prescription notes"
              />
            </section>

            <section className="rounded-xl border border-border p-4">
              <div className="mb-3 flex items-center gap-2">
                <IoShareSocialOutline />
                <h3 className="font-semibold">Issue Specialist Referral</h3>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Select
                  label="Target specialty"
                  value={referralSpecialty}
                  onChange={(e) => setReferralSpecialty(e.target.value)}
                >
                  {SPECIALTIES.map((sp) => (
                    <option key={sp} value={sp}>
                      {sp}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Referral urgency"
                  value={referralUrgency}
                  onChange={(e) => setReferralUrgency(e.target.value as Urgency)}
                >
                  {URGENCY_LEVELS.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl.charAt(0).toUpperCase() + lvl.slice(1)}
                    </option>
                  ))}
                </Select>
              </div>
              <label className="mt-3 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Clinical summary for specialist
                <textarea
                  className="mt-1 min-h-16 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm dark:bg-slate-900"
                  value={referralSummary}
                  onChange={(e) => setReferralSummary(e.target.value)}
                  placeholder="Reason for referral, pertinent findings, and requested consultation scope"
                />
              </label>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={issueReferral.isPending}
                  disabled={!referralSpecialty || referralSummary.trim().length < 5}
                  onClick={() => issueReferral.mutate()}
                >
                  Issue Specialist Referral
                </Button>
                {(referrals.data?.length ?? 0) > 0 && (
                  <span className="text-xs text-slate-500">
                    {referrals.data?.length} referral{referrals.data?.length === 1 ? "" : "s"} on record
                  </span>
                )}
              </div>
              {(referrals.data?.length ?? 0) > 0 && (
                <div className="mt-3 space-y-2 border-t border-border pt-3">
                  {referrals.data!.slice(0, 4).map((refItem) => (
                    <div
                      key={refItem.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-muted px-3 py-2 text-xs dark:bg-surface-dark-muted"
                    >
                      <div>
                        <span className="font-semibold">{refItem.target_specialty}</span> ·{" "}
                        <span className="text-slate-500">{refItem.clinical_summary}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={refItem.urgency === "critical" || refItem.urgency === "high" ? "danger" : "neutral"}>
                          {refItem.urgency}
                        </Badge>
                        <Badge tone={refItem.status === "booked" || refItem.status === "completed" ? "success" : "info"}>
                          {refItem.status}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-border p-4">
              <h3 className="mb-3 font-semibold">Follow-up</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Follow-up date/time"
                  type="datetime-local"
                  value={followUpAt}
                  onChange={(e) => setFollowUpAt(e.target.value)}
                />
                <Input
                  label="Instructions"
                  value={followUpInstructions}
                  onChange={(e) => setFollowUpInstructions(e.target.value)}
                />
              </div>
            </section>
            <section className="rounded-xl border border-border p-4">
              <h3 className="mb-3 font-semibold">Laboratory order</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Select
                  label="Verified laboratory"
                  value={labId}
                  onChange={(e) => setLabId(e.target.value)}
                >
                  <option value="">Select laboratory</option>
                  {(labs.data ?? []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.city ? " · " + l.city : ""}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                >
                  <option value="low">Low</option>
                  <option value="standard">Standard</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </Select>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {(tests.data ?? []).map((t) => (
                  <label
                    key={t.id}
                    className="flex gap-2 rounded-lg border border-border p-3 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={selectedTests.includes(t.id)}
                      onChange={() =>
                        setSelectedTests((a) =>
                          a.includes(t.id)
                            ? a.filter((x) => x !== t.id)
                            : [...a, t.id],
                        )
                      }
                    />
                    <span>
                      <b>{t.name}</b>{" "}
                      <span className="text-xs text-slate-400">{t.code}</span>
                    </span>
                  </label>
                ))}
              </div>
              <Button
                size="sm"
                className="mt-3"
                loading={order.isPending}
                disabled={!canWrite || !labId || !selectedTests.length}
                onClick={() =>
                  order.mutate({
                    appointmentId,
                    labId,
                    priority,
                    testIds: selectedTests,
                  })
                }
              >
                Create lab order
              </Button>
            </section>
            <div className="flex justify-end border-t border-border pt-4">
              <Button
                loading={save.isPending}
                disabled={!canWrite}
                onClick={saveEncounter}
              >
                Complete encounter & save
              </Button>
            </div>
          </div>
        )}
        {tab === "labs" && (
          <div className="space-y-3">
            {(reports.data ?? []).map((r) => (
              <div key={r.id} className="rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <b>{r.test_name ?? "Laboratory report"}</b>
                    <p className="text-xs text-slate-400">
                      {r.report_code} · {formatDateTime(r.created_at)}
                    </p>
                  </div>
                  <Badge tone={r.version_no > 1 ? "warning" : "success"}>
                    {r.version_no > 1 ? "Corrected v" + r.version_no : r.status}
                  </Badge>
                </div>
                {r.amendment_reason && (
                  <p className="mt-2 text-xs text-amber-700">
                    <span className="font-medium">Correction reason:</span>{" "}
                    {r.amendment_reason}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {r.file_id && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        const popup = window.open(
                          "about:blank",
                          "_blank",
                          "noopener,noreferrer",
                        );
                        try {
                          const url = await ehrService.openLabReportDocument(
                            r.id,
                          );
                          if (popup) popup.location.href = url;
                          else window.location.assign(url);
                        } catch (e) {
                          popup?.close();
                          toast(
                            "error",
                            e instanceof Error
                              ? e.message
                              : "Could not open laboratory document",
                          );
                        }
                      }}
                    >
                      Open report document
                    </Button>
                  )}
                </div>
                <div className="mt-2">
                  <LabResultView
                    result={parseStructuredLabResult(r.result_json)}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
        {tab === "prescriptions" && (
          <div className="space-y-4">
            {(substitutions.data ?? []).filter((s) => s.status === "pending").length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-800 dark:bg-amber-950/30">
                <p className="text-sm font-semibold">Pending Pharmacy Generic Substitutions</p>
                <div className="mt-2 space-y-2">
                  {(substitutions.data ?? [])
                    .filter((s) => s.status === "pending")
                    .map((sub) => (
                      <div
                        key={sub.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-3 text-xs dark:bg-slate-900"
                      >
                        <div>
                          <p className="font-semibold">
                            {sub.pharmacy?.name ?? "Pharmacy"} suggests:{" "}
                            {sub.suggested_medicine?.name ?? "Alternative"}
                          </p>
                          <p className="text-slate-500">Reason: {sub.reason}</p>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="success"
                            loading={respondSubstitution.isPending}
                            onClick={() =>
                              respondSubstitution.mutate({
                                subId: sub.id,
                                approve: true,
                                note: "Approved generic substitution",
                              })
                            }
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            loading={respondSubstitution.isPending}
                            onClick={() =>
                              respondSubstitution.mutate({
                                subId: sub.id,
                                approve: false,
                                note: "Keep original prescribed product",
                              })
                            }
                          >
                            Decline
                          </Button>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {(prescriptions.data ?? []).map((r) => (
              <div key={r.id} className="rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b>Prescription · {formatDateTime(r.created_at)}</b>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const ok = openPrintablePrescriptionWindow({
                        rxId: r.id,
                        patientName,
                        patientDhi: context.data?.digital_health_id,
                        issuedAt: formatDateTime(r.created_at),
                        notes: r.notes,
                        items: (r.prescription_items ?? []).map((i) => ({
                          name: i.medicines?.name || "Unknown medicine",
                          dosage: i.dosage,
                          frequency: i.frequency,
                          durationDays: i.duration_days,
                          instructions: i.instructions,
                        })),
                      });
                      if (!ok) toast("error", "Allow popups to print prescription");
                    }}
                  >
                    <IoPrintOutline /> Print / QR Rx
                  </Button>
                </div>
                {r.notes && <p className="mt-1 text-sm">{r.notes}</p>}
                {r.prescription_items?.map((i) => (
                  <p key={i.id} className="mt-1 text-sm text-slate-500">
                    {i.medicines?.name || "Unknown medicine"} · {i.dosage} ·{" "}
                    {i.frequency} · {i.duration_days} days
                  </p>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
