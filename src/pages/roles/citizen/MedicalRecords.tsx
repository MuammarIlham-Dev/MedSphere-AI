import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { PageHeader, Skeleton, EmptyState } from '@/components/ui/KpiCard';
import { PageTransition } from '@/components/transitions/PageTransition';
import { formatDateTime } from '@/lib/utils';
import {
  useMyMedicalRecords,
  useMyLabReports,
  useMyPrescriptions,
  useLabReportHistory,
  useMyClinicalReferrals,
  useMyLabOrders,
  useLabTests,
  useVerifiedLaboratories,
  useCreateCitizenLabOrder,
} from '@/hooks/queries/useEhrQueries';
import { LabResultView } from '@/components/laboratory/LabResultView';
import { parseStructuredLabResult } from '@/types/laboratory';
import { MedicationReminderPanel } from '@/components/ehr/MedicationReminderPanel';
import { PrescriptionSharingPanel } from '@/components/ehr/PrescriptionSharingPanel';
import { VaccinationPanel } from '@/components/ehr/VaccinationPanel';
import { DocumentVaultCard } from '@/components/ehr/DocumentVaultCard';
import { BillingSummaryPanel } from '@/components/ehr/BillingSummaryPanel';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useReveal } from '@/lib/gsap';
import { IoDocumentTextOutline, IoMedkitOutline, IoFlaskOutline, IoCalendarOutline, IoPrintOutline, IoQrCodeOutline, IoArrowForwardOutline } from 'react-icons/io5';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { ehrService } from '@/services/ehr.service';
import { useUiStore } from '@/stores/uiStore';
import { useAuthStore } from '@/stores/authStore';
import { useQuery } from '@tanstack/react-query';
import { useI18n } from '@/lib/i18n';
import { encodeQrMatrix } from '@/lib/qrCode';
import type { MedicalRecord, Urgency } from '@/types';

/** Generates an ISO/IEC 18004 SVG QR verification matrix using DOM APIs (no innerHTML). */
function buildQrSvgElement(doc: Document, payload: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const matrix = encodeQrMatrix(payload);
  const mod = 3;
  const quiet = 12;
  const viewSize = matrix.length * mod + quiet * 2;
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('width', '96');
  svg.setAttribute('height', '96');
  svg.setAttribute('viewBox', `0 0 ${viewSize} ${viewSize}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'After-Visit Summary QR verification code');

  const bg = doc.createElementNS(ns, 'rect');
  bg.setAttribute('width', String(viewSize));
  bg.setAttribute('height', String(viewSize));
  bg.setAttribute('fill', '#ffffff');
  svg.appendChild(bg);

  for (let r = 0; r < matrix.length; r += 1) {
    for (let c = 0; c < matrix.length; c += 1) {
      if (matrix[r]?.[c]) {
        const rect = doc.createElementNS(ns, 'rect');
        rect.setAttribute('x', String(c * mod + quiet));
        rect.setAttribute('y', String(r * mod + quiet));
        rect.setAttribute('width', String(mod));
        rect.setAttribute('height', String(mod));
        rect.setAttribute('fill', '#0f172a');
        svg.appendChild(rect);
      }
    }
  }
  return svg;
}

function appendAvsSection(doc: Document, parent: HTMLElement, heading: string, bodyText: string) {
  const section = doc.createElement('section');
  section.style.marginTop = '14px';
  section.style.padding = '12px';
  section.style.border = '1px solid #e2e8f0';
  section.style.borderRadius = '8px';

  const h3 = doc.createElement('h3');
  h3.textContent = heading;
  h3.style.margin = '0 0 6px 0';
  h3.style.fontSize = '13px';
  h3.style.color = '#334155';

  const p = doc.createElement('p');
  p.textContent = bodyText;
  p.style.margin = '0';
  p.style.fontSize = '14px';
  p.style.color = '#0f172a';
  p.style.whiteSpace = 'pre-wrap';

  section.appendChild(h3);
  section.appendChild(p);
  parent.appendChild(section);
}

export function MedicalRecords() {
  const { t } = useI18n();
  const profile = useAuthStore((s) => s.profile);
  const { data: records, isLoading: loadingRecords } = useMyMedicalRecords();
  const { data: labReports, isLoading: loadingLabs } = useMyLabReports();
  const { data: prescriptions, isLoading: loadingPrescriptions } = useMyPrescriptions();
  const { data: referrals } = useMyClinicalReferrals();
  const { data: labOrders, isLoading: loadingLabOrders } = useMyLabOrders();
  const { data: labTests } = useLabTests();
  const { data: verifiedLabs } = useVerifiedLaboratories();
  const createCitizenLabOrder = useCreateCitizenLabOrder();

  const navigate = useNavigate();
  const toast = useUiStore((s) => s.toast);
  const [historyReportId, setHistoryReportId] = useState<string | null>(null);
  const [versionHistoryReportId, setVersionHistoryReportId] = useState<string | null>(null);

  // Self-service diagnostic booking state
  const [showLabBooking, setShowLabBooking] = useState(false);
  const [selectedLabId, setSelectedLabId] = useState('');
  const [selectedTestIds, setSelectedTestIds] = useState<string[]>([]);
  const [collectionType, setCollectionType] = useState<'walk_in' | 'home_collection'>('walk_in');
  const [collectionAddress, setCollectionAddress] = useState(() => profile?.address || profile?.city || '');
  const [collectionWindow, setCollectionWindow] = useState('08:00 AM - 10:00 AM');
  const [labPriority, setLabPriority] = useState<Urgency>('standard');
  const walkInId = useId();
  const homeCollectId = useId();

  const versionHistory = useLabReportHistory(versionHistoryReportId ?? undefined);
  const history = useQuery({
    queryKey: ['lab-report-access-history', historyReportId],
    queryFn: () => ehrService.labReportAccessHistory(historyReportId!),
    enabled: !!historyReportId,
  });

  const openReport = async (reportId: string) => {
    const popup = window.open('about:blank', '_blank', 'noopener,noreferrer');
    try {
      const url = await ehrService.openLabReportDocument(reportId);
      if (popup) popup.location.href = url;
      else window.location.assign(url);
    } catch (error) {
      popup?.close();
      toast('error', error instanceof Error ? error.message : 'Could not open laboratory document');
    }
  };

  const openPatientAttachment = async (fileId: string) => {
    const popup = window.open('about:blank', '_blank', 'noopener,noreferrer');
    try {
      const url = await ehrService.openPatientDocument(fileId);
      if (popup) popup.location.href = url;
      else window.location.assign(url);
    } catch (error) {
      popup?.close();
      toast('error', error instanceof Error ? error.message : 'Could not open uploaded document');
    }
  };

  const printAfterVisitSummary = (record: MedicalRecord) => {
    const popup = window.open('', '_blank', 'width=840,height=920');
    if (!popup) {
      toast('error', 'Popup blocked — allow popups in your browser to print the After-Visit Summary');
      return;
    }
    popup.opener = null;

    const doc = popup.document;
    doc.title = `After-Visit Summary · ${record.title}`;
    const body = doc.body;
    body.textContent = '';
    body.style.fontFamily = 'system-ui, -apple-system, sans-serif';
    body.style.padding = '32px';
    body.style.color = '#0f172a';
    body.style.maxWidth = '760px';
    body.style.margin = '0 auto';

    const header = doc.createElement('header');
    header.style.display = 'flex';
    header.style.justifyContent = 'space-between';
    header.style.alignItems = 'flex-start';
    header.style.borderBottom = '2px solid #0f172a';
    header.style.paddingBottom = '16px';

    const left = doc.createElement('div');
    const h1 = doc.createElement('h1');
    h1.textContent = 'MedSphere AI — After-Visit Summary (AVS)';
    h1.style.margin = '0 0 6px 0';
    h1.style.fontSize = '20px';
    const meta = doc.createElement('p');
    meta.textContent = `Patient: ${profile?.full_name ?? 'Citizen'} · DHI: ${profile?.digital_health_id ?? '—'}`;
    meta.style.margin = '0 0 4px 0';
    meta.style.fontSize = '13px';
    const dateLine = doc.createElement('p');
    dateLine.textContent = `Visit Title: ${record.title} · Recorded: ${formatDateTime(record.created_at)}`;
    dateLine.style.margin = '0';
    dateLine.style.fontSize = '12px';
    dateLine.style.color = '#475569';
    left.appendChild(h1);
    left.appendChild(meta);
    left.appendChild(dateLine);

    const qrBox = doc.createElement('div');
    qrBox.style.textAlign = 'center';
    const verificationCode = `AVS-${record.id.slice(0, 8).toUpperCase()}`;
    const qrPayload = `MEDSPHERE-AVS|${record.id}|${profile?.digital_health_id ?? ''}|${record.created_at}`;
    qrBox.appendChild(buildQrSvgElement(doc, qrPayload));
    const codeCap = doc.createElement('div');
    codeCap.textContent = verificationCode;
    codeCap.style.fontSize = '10px';
    codeCap.style.fontFamily = 'monospace';
    codeCap.style.marginTop = '4px';
    qrBox.appendChild(codeCap);

    header.appendChild(left);
    header.appendChild(qrBox);
    body.appendChild(header);

    appendAvsSection(doc, body, 'Diagnosis', record.diagnosis || 'None documented');
    if (record.notes) appendAvsSection(doc, body, 'Clinical Notes', record.notes);
    if (record.care_plan) appendAvsSection(doc, body, 'Care Plan & Instructions', record.care_plan);

    const vitalsEntries = Object.entries(record.vitals ?? {});
    if (vitalsEntries.length > 0) {
      appendAvsSection(
        doc,
        body,
        'Recorded Vitals',
        vitalsEntries.map(([k, v]) => `${k}: ${String(v)}`).join(' · '),
      );
    }

    if (record.follow_up_at) {
      appendAvsSection(
        doc,
        body,
        'Follow-up Plan',
        `${formatDateTime(record.follow_up_at)}${record.follow_up_instructions ? ` — ${record.follow_up_instructions}` : ''}`,
      );
    }

    const footer = doc.createElement('footer');
    footer.style.marginTop = '24px';
    footer.style.fontSize = '11px';
    footer.style.color = '#64748b';
    footer.textContent = `Verified electronic summary (${verificationCode}). Present QR reference at partner pharmacies or clinics.`;
    body.appendChild(footer);

    popup.focus();
    popup.print();
  };

  const handleBookLabOrder = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedLabId || selectedTestIds.length === 0) return;
    if (collectionType === 'home_collection' && !collectionAddress.trim()) {
      toast('error', 'Collection address is required for home phlebotomy');
      return;
    }
    createCitizenLabOrder.mutate(
      {
        labId: selectedLabId,
        testIds: selectedTestIds,
        collectionType,
        collectionAddress: collectionType === 'home_collection' ? collectionAddress : null,
        collectionWindow: collectionType === 'home_collection' ? collectionWindow : null,
        priority: labPriority,
      },
      {
        onSuccess: () => {
          setShowLabBooking(false);
          setSelectedTestIds([]);
        },
      },
    );
  };

  const rootRef = useRef<HTMLDivElement>(null);
  useReveal(rootRef);
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#diagnostics') {
      document.getElementById('diagnostics')?.scrollIntoView?.({ behavior: 'smooth' });
    }
  }, []);
  const followUps = (records ?? []).filter((r) => !!r.follow_up_at);
  const openReferrals = (referrals ?? []).filter((r) => r.status === 'open');

  return (
    <PageTransition>
      <div ref={rootRef} className="space-y-6">
        <PageHeader
          title={t('records.title')}
          subtitle={t('records.subtitle')}
        />

        {/* Open Clinical Specialist Referrals Banner */}
        {openReferrals.length > 0 && (
          <Card className="p-5 border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/50 dark:bg-emerald-950/20">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2">
                <IoMedkitOutline className="h-5 w-5 text-emerald-600" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">{t('records.referralsTitle')}</h2>
              </div>
              <Badge tone="success">{openReferrals.length} Open</Badge>
            </div>
            <div className="space-y-2.5">
              {openReferrals.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200/80 bg-white px-4 py-3 text-sm dark:border-white/10 dark:bg-surface-dark-soft">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">{r.target_specialty}</span>
                      <Badge tone={r.urgency === 'critical' || r.urgency === 'high' ? 'danger' : 'info'}>{r.urgency}</Badge>
                      <span className="text-xs text-slate-400">{formatDateTime(r.created_at)}</span>
                    </div>
                    {r.clinical_summary && (
                      <p className="text-xs text-slate-600 dark:text-slate-300">{r.clinical_summary}</p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    onClick={() => navigate('/app/directory?specialty=' + encodeURIComponent(r.target_specialty) + '&referral=' + r.id)}
                  >
                    {t('records.bookSpecialist')} <IoArrowForwardOutline className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        )}

        {followUps.length > 0 && (
          <Card className="p-5 border-brand-200 dark:border-brand-900/50">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2">
                <IoCalendarOutline className="h-5 w-5 text-brand-600" />
                <h2 className="text-base font-semibold">Recommended Clinical Follow-Ups</h2>
              </div>
              <Button size="sm" onClick={() => navigate('/app/directory')}>Book Follow-Up</Button>
            </div>
            <div className="space-y-2">
              {followUps.slice(0, 3).map((fu) => (
                <div key={fu.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm dark:bg-surface-dark-muted">
                  <div>
                    <p className="font-medium text-slate-900 dark:text-white">{fu.title}</p>
                    {fu.follow_up_instructions && <p className="text-xs text-slate-500">{fu.follow_up_instructions}</p>}
                  </div>
                  <Badge tone="info">Due {formatDateTime(fu.follow_up_at!)}</Badge>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Track Active Diagnostic Orders & Book Lab Test / Home Phlebotomy */}
        <Card id="diagnostics" className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-white/5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300">
                <IoFlaskOutline className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold">{t('records.diagnosticsTitle')}</h2>
                <p className="text-xs text-slate-500">Book verified lab tests for walk-in or home sample collection, view prep instructions, and track specimen barcodes.</p>
              </div>
            </div>
            <Button size="sm" onClick={() => setShowLabBooking((v) => !v)}>
              {showLabBooking ? 'Close Booking' : 'Book Lab Test / Home Collection'}
            </Button>
          </div>

          {showLabBooking && (
            <form onSubmit={handleBookLabOrder} className="mt-4 space-y-4 rounded-xl border border-slate-200 p-4 dark:border-white/10">
              <div className="grid gap-3 sm:grid-cols-2">
                <Select
                  label="Verified Laboratory"
                  required
                  value={selectedLabId}
                  onChange={(e) => setSelectedLabId(e.target.value)}
                >
                  <option value="">Select a verified lab</option>
                  {(verifiedLabs ?? []).map((lab) => (
                    <option key={lab.id} value={lab.id}>
                      {lab.name}{lab.city ? ` · ${lab.city}` : ''}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Priority"
                  value={labPriority}
                  onChange={(e) => setLabPriority(e.target.value as Urgency)}
                >
                  <option value="standard">Standard</option>
                  <option value="high">High</option>
                  <option value="low">Low</option>
                  <option value="critical">Critical</option>
                </Select>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-xs font-medium text-slate-600 dark:text-slate-300">Sample Collection Method</legend>
                <div className="flex flex-wrap gap-4 pt-1">
                  <div className="flex items-center gap-2">
                    <input
                      id={walkInId}
                      type="radio"
                      name="collection_type"
                      checked={collectionType === 'walk_in'}
                      onChange={() => setCollectionType('walk_in')}
                    />
                    <label htmlFor={walkInId} className="text-sm text-slate-700 dark:text-slate-200">Walk-in Laboratory Visit</label>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id={homeCollectId}
                      type="radio"
                      name="collection_type"
                      checked={collectionType === 'home_collection'}
                      onChange={() => setCollectionType('home_collection')}
                    />
                    <label htmlFor={homeCollectId} className="text-sm text-slate-700 dark:text-slate-200">Home Phlebotomy Collection</label>
                  </div>
                </div>
              </fieldset>

              {collectionType === 'home_collection' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    label="Home Collection Address"
                    required
                    value={collectionAddress}
                    onChange={(e) => setCollectionAddress(e.target.value)}
                    placeholder="House, road, sector, city"
                  />
                  <Input
                    label="Preferred Collection Window"
                    value={collectionWindow}
                    onChange={(e) => setCollectionWindow(e.target.value)}
                    placeholder="e.g. 08:00 AM - 10:00 AM"
                  />
                </div>
              )}

              <div>
                <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-300">Select Diagnostic Tests</p>
                <div className="grid gap-2 sm:grid-cols-2 max-h-60 overflow-y-auto pr-1">
                  {(labTests ?? []).map((test) => {
                    const checked = selectedTestIds.includes(test.id);
                    const testCheckId = `citizen-lab-test-${test.id}`;
                    return (
                      <div key={test.id} className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-sm dark:border-white/10">
                        <input
                          id={testCheckId}
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedTestIds((prev) =>
                              prev.includes(test.id) ? prev.filter((id) => id !== test.id) : [...prev, test.id],
                            )
                          }
                          className="mt-1"
                        />
                        <label htmlFor={testCheckId} className="flex-1 cursor-pointer">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-slate-900 dark:text-white">{test.name}</span>
                            <span className="text-xs font-semibold text-brand-700 dark:text-brand-300">৳{Number(test.price ?? 0).toFixed(0)}</span>
                          </div>
                          <p className="text-xs text-slate-400">{test.code}{test.sample_type ? ` · ${test.sample_type}` : ''}</p>
                          {test.prep_instructions && (
                            <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Prep: {test.prep_instructions}</p>
                          )}
                        </label>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setShowLabBooking(false)}>Cancel</Button>
                <Button
                  type="submit"
                  loading={createCitizenLabOrder.isPending}
                  disabled={!selectedLabId || selectedTestIds.length === 0}
                >
                  Confirm Diagnostic Booking
                </Button>
              </div>
            </form>
          )}

          <div className="mt-4 space-y-3">
            {loadingLabOrders && <Skeleton className="h-16 w-full" />}
            {!loadingLabOrders && !(labOrders ?? []).length && (
              <EmptyState title="No active diagnostic orders" hint="Book a lab test above for walk-in testing or home phlebotomy." />
            )}
            {(labOrders ?? []).map((ord) => (
              <div key={ord.order_id} className="rounded-xl border border-slate-200 p-4 text-sm dark:border-white/10">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {ord.lab_name}{ord.lab_city ? ` · ${ord.lab_city}` : ''}
                    </p>
                    <p className="text-xs text-slate-500">
                      Booked {formatDateTime(ord.booked_at)} ·{' '}
                      {ord.collection_type === 'home_collection'
                        ? `Home Phlebotomy${ord.collection_address ? `: ${ord.collection_address}` : ''}${ord.collection_window ? ` (${ord.collection_window})` : ''}`
                        : 'Walk-in Sample Collection'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={ord.collection_type === 'home_collection' ? 'info' : 'neutral'}>
                      {ord.collection_type === 'home_collection' ? 'Home Phlebotomy' : 'Walk-in'}
                    </Badge>
                    <Badge tone={ord.order_status === 'delivered' || ord.order_status === 'verified' ? 'success' : 'brand'}>
                      {ord.order_status}
                    </Badge>
                  </div>
                </div>
                <div className="mt-3 space-y-2">
                  {(ord.items ?? []).map((item) => (
                    <div key={item.item_id} className="rounded-lg bg-slate-50 p-3 dark:bg-white/5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-900 dark:text-white">{item.test_name}</span>
                          {item.specimen_barcode && (
                            <code className="rounded bg-slate-200/80 px-2 py-0.5 text-[11px] font-mono text-slate-700 dark:bg-white/10 dark:text-slate-200">
                              {item.specimen_barcode}
                            </code>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge tone="neutral">{item.sample_status}</Badge>
                          <span className="text-xs font-semibold">৳{Number(item.price ?? 0).toFixed(0)}</span>
                        </div>
                      </div>
                      {item.prep_instructions && (
                        <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                          Prep instructions: {item.prep_instructions}
                        </p>
                      )}
                      {item.sample_rejection_reason && (
                        <p className="mt-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
                          Sample re-collection needed: {item.sample_rejection_reason}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <MedicationReminderPanel />
        <PrescriptionSharingPanel />
        <VaccinationPanel />
        <DocumentVaultCard />

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Prescriptions Section */}
          <Card className="p-5 flex flex-col gap-4">
            <div className="flex items-center gap-3 border-b border-slate-100 dark:border-white/5 pb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400">
                <IoMedkitOutline className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold">Active Prescriptions</h2>
            </div>

            <div className="flex flex-col gap-3">
              {loadingPrescriptions && <Skeleton className="h-20 w-full" />}
              {!loadingPrescriptions && !prescriptions?.length && (
                <EmptyState title="No prescriptions" hint="You don't have any recent prescriptions." />
              )}
              {prescriptions?.map((p) => (
                <div key={p.id} className="rounded-xl border border-slate-200 dark:border-white/10 p-4">
                  <div className="flex justify-between items-start mb-2">
                    <div>
                      <p className="font-medium text-sm">Dr. {p.doctor?.full_name}</p>
                      <p className="text-xs text-slate-500">{formatDateTime(p.created_at)}</p>
                    </div>
                    <Badge tone={p.status === 'active' ? 'success' : 'neutral'}>{p.status}</Badge>
                  </div>
                  <ul className="mt-3 space-y-2">
                    {p.items?.map((item) => (
                      <li key={item.id} className="flex justify-between text-sm">
                        <span className="font-medium">{item.medicine?.name}</span>
                        <span className="text-slate-500 text-xs text-right">
                          {item.dosage} · {item.frequency} <br /> ({item.duration_days} days)
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Card>

          {/* Lab Reports Section */}
          <Card className="p-5 flex flex-col gap-4">
            <div className="flex items-center gap-3 border-b border-slate-100 dark:border-white/5 pb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-100 text-brand-600 dark:bg-brand-900/30 dark:text-brand-400">
                <IoFlaskOutline className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold">Lab Reports</h2>
            </div>

            <div className="flex flex-col gap-3">
              {loadingLabs && <Skeleton className="h-16 w-full" />}
              {!loadingLabs && !labReports?.length && (
                <EmptyState title="No lab reports" hint="You don't have any recent lab results." />
              )}
              {labReports?.map((report) => (
                <div key={report.id} className="rounded-xl border border-slate-200 dark:border-white/10 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-sm">{report.test_name ?? report.report_code}</p>
                      <p className="text-xs text-slate-500">{formatDateTime(report.created_at)}</p>
                    </div>
                    <Badge tone={report.version_no > 1 ? 'warning' : 'success'}>
                      {report.version_no > 1 ? 'Corrected v' + report.version_no : report.status}
                    </Badge>
                  </div>
                  <div className="mt-3">
                    <LabResultView result={parseStructuredLabResult(report.result_json)} />
                    {report.amendment_reason && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300"><span className="font-medium">Correction reason:</span> {report.amendment_reason}</p>}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {report.file_id && <Button size="sm" onClick={() => void openReport(report.id)}>Open report document</Button>}
                    <Button size="sm" variant="ghost" onClick={() => setHistoryReportId(historyReportId === report.id ? null : report.id)}>
                      {historyReportId === report.id ? 'Hide access history' : 'Access history'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setVersionHistoryReportId(versionHistoryReportId === report.id ? null : report.id)}>
                      {versionHistoryReportId === report.id ? 'Hide version history' : 'Version history'}
                    </Button>
                  </div>
                  {versionHistoryReportId === report.id && (
                    <div className="mt-3 space-y-2 rounded-lg bg-surface-muted p-3 dark:bg-surface-dark-muted">
                      {versionHistory.isLoading && <p className="text-xs text-slate-500">Loading report versions…</p>}
                      {!versionHistory.isLoading && versionHistory.data?.map((version) => (
                        <div key={version.report_id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 py-2 text-xs last:border-0 dark:border-white/10">
                          <div>
                            <span className="font-medium">Version {version.version_no}</span>
                            <span className="ml-2 capitalize text-slate-500">{version.status}</span>
                            {version.is_current && <span className="ml-2 font-medium text-success-600">Current</span>}
                            {version.amendment_reason && <p className="mt-1 text-slate-500">{version.amendment_reason}</p>}
                          </div>
                          <span className="text-slate-500">{formatDateTime(version.created_at)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {historyReportId === report.id && (
                    <div className="mt-3 rounded-lg bg-surface-muted p-3 dark:bg-surface-dark-muted">
                      {history.isLoading && <p className="text-xs text-slate-500">Loading access history…</p>}
                      {!history.isLoading && history.data?.length === 0 && <p className="text-xs text-slate-500">No document opens recorded yet.</p>}
                      {history.data?.map((entry, index) => (
                        <div key={entry.accessed_at + ':' + index} className="flex flex-wrap justify-between gap-2 border-b border-slate-200 py-2 text-xs last:border-0 dark:border-white/10">
                          <span>{entry.accessor_name} · {entry.accessor_role.replace('_', ' ')}</span>
                          <span className="text-slate-500">{formatDateTime(entry.accessed_at)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>

          {/* Medical Records Section */}
          <Card className="p-5 flex flex-col gap-4 lg:col-span-2">
            <div className="flex items-center gap-3 border-b border-slate-100 dark:border-white/5 pb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400">
                <IoDocumentTextOutline className="h-5 w-5" />
              </div>
              <h2 className="text-lg font-semibold">Consultation History &amp; Documents</h2>
            </div>

            <div className="flex flex-col gap-3">
              {loadingRecords && <Skeleton className="h-20 w-full" />}
              {!loadingRecords && !records?.length && (
                <EmptyState title="No records" hint="Your consultation history will appear here." />
              )}
              {records?.map((record) => (
                <div key={record.id} className="rounded-xl border border-slate-200 dark:border-white/10 p-4">
                  <div className="flex flex-wrap justify-between items-start gap-2">
                    <div>
                      <h3 className="font-semibold text-sm">{record.title}</h3>
                      <p className="text-xs text-slate-500">{formatDateTime(record.created_at)}</p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => printAfterVisitSummary(record)}
                    >
                      <IoQrCodeOutline className="h-4 w-4" />
                      <IoPrintOutline className="h-4 w-4" />
                      {t('records.printAvs')}
                    </Button>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2 text-sm text-slate-600 dark:text-slate-400">
                    <div>
                      <p className="font-medium text-slate-900 dark:text-slate-200">Diagnosis</p>
                      <p>{record.diagnosis || 'None'}</p>
                    </div>
                    <div>
                      <p className="font-medium text-slate-900 dark:text-slate-200">Notes</p>
                      <p>{record.notes || 'None'}</p>
                    </div>
                    {record.care_plan && (
                      <div className="sm:col-span-2">
                        <p className="font-medium text-slate-900 dark:text-slate-200">Care Plan</p>
                        <p>{record.care_plan}</p>
                      </div>
                    )}
                  </div>
                  {record.vitals && Object.keys(record.vitals).length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {Object.entries(record.vitals).map(([k, v]) => (
                        <Badge key={k} tone="neutral">
                          {k}: {String(v)}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {(record.follow_up_at || (record.attachments && record.attachments.length > 0)) && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-white/5">
                      {record.follow_up_at && (
                        <Badge tone="info">
                          Follow-up: {formatDateTime(record.follow_up_at)}
                          {record.follow_up_instructions ? ` · ${record.follow_up_instructions}` : ''}
                        </Badge>
                      )}
                      {record.attachments?.map((fileId, idx) => (
                        <Button
                          key={fileId}
                          size="sm"
                          variant="secondary"
                          onClick={() => void openPatientAttachment(fileId)}
                        >
                          Open Attachment {idx + 1}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </div>

        <BillingSummaryPanel />
      </div>
    </PageTransition>
  );
}

export default MedicalRecords;
