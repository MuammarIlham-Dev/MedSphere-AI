import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { handleOptions, jsonResponse } from '../_shared/cors.ts';

const ALLOWED_FHIR_RESOURCE_TYPES = new Set([
  'Observation',
  'Patient',
  'DiagnosticReport',
  'Condition',
  'MedicationRequest',
  'Bundle',
]);

const MAX_BUNDLE_ENTRIES = 50;

interface FhirCoding {
  code?: unknown;
  display?: unknown;
}

interface FhirObservationPayload {
  resourceType?: unknown;
  code?: {
    coding?: FhirCoding[];
    text?: unknown;
  };
  valueQuantity?: {
    value?: unknown;
    unit?: unknown;
  };
}

interface FhirBundleEntryInput {
  resource?: unknown;
}

interface FhirGatewayPayload extends FhirObservationPayload {
  action?: unknown;
  type?: unknown;
  entry?: unknown;
}

interface ProfileRow {
  id: string;
  full_name: string;
  dob: string | null;
  gender: string | null;
  blood_group: string | null;
  digital_health_id: string;
  phone: string | null;
  address: string | null;
  city: string | null;
  country: string;
  updated_at: string;
}

interface MedicalRecordRow {
  id: string;
  type: string;
  title: string;
  diagnosis: string | null;
  notes: string | null;
  vitals: Record<string, unknown> | null;
  created_at: string;
}

interface VaccinationRow {
  id: string;
  vaccine_name: string;
  dose_no: number;
  administered_at: string;
  administered_by: string | null;
  batch_no: string | null;
  next_due_at: string | null;
}

interface PrescriptionItemJoined {
  id: string;
  dosage: string;
  frequency: string;
  duration_days: number;
  instructions: string | null;
  medicines:
    | {
        name: string;
        generic_name: string | null;
        form: string | null;
        strength: string | null;
        atc_code: string | null;
      }
    | Array<{
        name: string;
        generic_name: string | null;
        form: string | null;
        strength: string | null;
        atc_code: string | null;
      }>
    | null;
}

interface PrescriptionRow {
  id: string;
  status: string;
  notes: string | null;
  created_at: string;
  prescription_items: PrescriptionItemJoined[] | null;
}

function mapMedicationRequestStatus(status: string): string {
  switch (status.toLowerCase()) {
    case 'active':
      return 'active';
    case 'fulfilled':
    case 'completed':
      return 'completed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'unknown';
  }
}

async function persistObservation(
  supabase: SupabaseClient,
  obs: FhirObservationPayload,
): Promise<{ recordId: string | null; error: boolean }> {
  const primaryCoding = Array.isArray(obs.code?.coding) ? obs.code.coding[0] : undefined;
  const fallbackTitle = typeof obs.code?.text === 'string' ? obs.code.text.trim() : '';
  const display =
    typeof primaryCoding?.display === 'string' && primaryCoding.display.trim()
      ? primaryCoding.display.trim().slice(0, 200)
      : fallbackTitle
        ? fallbackTitle.slice(0, 200)
        : 'Wearable vital sign recorded';
  const code =
    typeof primaryCoding?.code === 'string' && primaryCoding.code.trim()
      ? primaryCoding.code.trim().slice(0, 64)
      : 'observation';

  const rawVal = obs.valueQuantity?.value;
  const validVal =
    (typeof rawVal === 'number' && Number.isFinite(rawVal)) ||
    (typeof rawVal === 'string' && rawVal.trim().length > 0)
      ? String(rawVal).trim().slice(0, 64)
      : null;
  const unit =
    typeof obs.valueQuantity?.unit === 'string'
      ? obs.valueQuantity.unit.trim().slice(0, 32)
      : '';

  const { data, error: rpcError } = await supabase.rpc('ingest_fhir_observation', {
    p_title: display,
    p_notes: validVal !== null ? `Value: ${validVal} ${unit}`.trim() : 'FHIR Observation ingested',
    p_vitals: validVal !== null ? { [code]: `${validVal} ${unit}`.trim() } : {},
  });

  if (rpcError) {
    console.error('FHIR RPC error:', rpcError.code ?? 'unknown');
    return { recordId: null, error: true };
  }

  return { recordId: typeof data === 'string' ? data : null, error: false };
}

interface LabReportFhirRow {
  id: string;
  report_code: string;
  status: string;
  is_critical_value: boolean;
  result_json: Record<string, unknown> | null;
  delivered_at: string | null;
  created_at: string;
  lab_tests: { name?: string; code?: string } | Array<{ name?: string; code?: string }> | null;
  lab_orders: { patient_id: string } | Array<{ patient_id: string }> | null;
}

async function assembleCallerBundle(
  req: Request,
  supabase: SupabaseClient,
  userId: string,
): Promise<Response> {
  const [profileRes, recordsRes, vaccinationsRes, prescriptionsRes, labReportsRes] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name, dob, gender, blood_group, digital_health_id, phone, address, city, country, updated_at')
      .eq('id', userId)
      .maybeSingle(),
    supabase
      .from('medical_records')
      .select('id, type, title, diagnosis, notes, vitals, created_at')
      .eq('patient_id', userId)
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('vaccinations')
      .select('id, vaccine_name, dose_no, administered_at, administered_by, batch_no, next_due_at')
      .eq('patient_id', userId)
      .order('administered_at', { ascending: false })
      .limit(100),
    supabase
      .from('prescriptions')
      .select(
        'id, status, notes, created_at, prescription_items(id, dosage, frequency, duration_days, instructions, medicines:medicine_id(name, generic_name, form, strength, atc_code))',
      )
      .eq('patient_id', userId)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase
      .from('lab_reports')
      .select(
        'id, report_code, status, is_critical_value, result_json, delivered_at, created_at, lab_tests:test_id(name, code), lab_orders!inner(patient_id)',
      )
      .eq('lab_orders.patient_id', userId)
      .eq('is_current', true)
      .in('status', ['verified', 'delivered'])
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  if (profileRes.error || recordsRes.error || vaccinationsRes.error || prescriptionsRes.error) {
    console.error(
      'FHIR bundle query failed:',
      profileRes.error?.code ?? recordsRes.error?.code ?? vaccinationsRes.error?.code ?? prescriptionsRes.error?.code ?? 'unknown',
    );
    return jsonResponse(req, { error: 'Failed to export FHIR bundle' }, 500);
  }

  const profile = profileRes.data as ProfileRow | null;
  const records = (recordsRes.data ?? []) as MedicalRecordRow[];
  const vaccinations = (vaccinationsRes.data ?? []) as VaccinationRow[];
  const prescriptions = (prescriptionsRes.data ?? []) as PrescriptionRow[];

  const patientResource = {
    resourceType: 'Patient',
    id: userId,
    meta: profile?.updated_at ? { lastUpdated: profile.updated_at } : undefined,
    identifier: profile?.digital_health_id
      ? [{ use: 'official', system: 'https://medsphere.ai/dhi', value: profile.digital_health_id }]
      : undefined,
    active: true,
    name: profile?.full_name ? [{ use: 'official', text: profile.full_name }] : undefined,
    telecom: profile?.phone ? [{ system: 'phone', value: profile.phone, use: 'mobile' }] : undefined,
    gender: profile?.gender && ['male', 'female', 'other'].includes(profile.gender) ? profile.gender : 'unknown',
    birthDate: profile?.dob ?? undefined,
    address:
      profile?.address || profile?.city || profile?.country
        ? [{ text: profile.address ?? undefined, city: profile.city ?? undefined, country: profile.country || 'BD' }]
        : undefined,
  };

  const observationResources = records.map((rec) => {
    const vitalsEntries =
      rec.vitals && typeof rec.vitals === 'object' && !Array.isArray(rec.vitals)
        ? Object.entries(rec.vitals).map(([key, val]) => ({
            code: { text: key },
            valueString: String(val),
          }))
        : [];
    const summaryText = [rec.diagnosis, rec.notes].filter(Boolean).join(' — ');

    return {
      resourceType: 'Observation',
      id: rec.id,
      status: 'final',
      category: [
        {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/observation-category',
              code: rec.type === 'lab' ? 'laboratory' : rec.type === 'imaging' ? 'imaging' : 'vital-signs',
              display: rec.type,
            },
          ],
        },
      ],
      code: {
        coding: [{ system: 'https://medsphere.ai/fhir/CodeSystem/record-type', code: rec.type, display: rec.title }],
        text: rec.title,
      },
      subject: { reference: `Patient/${userId}` },
      effectiveDateTime: rec.created_at,
      ...(summaryText ? { valueString: summaryText } : {}),
      ...(vitalsEntries.length > 0 ? { component: vitalsEntries } : {}),
    };
  });

  const immunizationResources = vaccinations.map((vax) => ({
    resourceType: 'Immunization',
    id: vax.id,
    status: 'completed',
    vaccineCode: { text: vax.vaccine_name },
    patient: { reference: `Patient/${userId}` },
    occurrenceDateTime: vax.administered_at,
    ...(vax.batch_no ? { lotNumber: vax.batch_no } : {}),
    ...(vax.administered_by ? { performer: [{ actor: { display: vax.administered_by } }] } : {}),
    protocolApplied: [{ doseNumberPositiveInt: vax.dose_no }],
  }));

  const medicationRequestResources = prescriptions.map((rx) => {
    const items = rx.prescription_items ?? [];
    const normalizedItems = items.map((item) => {
      const med = Array.isArray(item.medicines) ? item.medicines[0] : item.medicines;
      return { item, med };
    });
    const medNames = normalizedItems.map((entry) => entry.med?.name).filter((name): name is string => Boolean(name));
    const firstMed = normalizedItems.find((entry) => entry.med)?.med;

    return {
      resourceType: 'MedicationRequest',
      id: rx.id,
      status: mapMedicationRequestStatus(rx.status),
      intent: 'order',
      subject: { reference: `Patient/${userId}` },
      authoredOn: rx.created_at,
      medicationCodeableConcept: {
        text: medNames.length > 0 ? medNames.join(', ') : 'Prescribed medication',
        ...(firstMed?.atc_code
          ? {
              coding: [
                {
                  system: 'http://www.whocc.no/atc',
                  code: firstMed.atc_code,
                  display: firstMed.name,
                },
              ],
            }
          : {}),
      },
      ...(normalizedItems.length > 0
        ? {
            dosageInstruction: normalizedItems.map(({ item, med }) => ({
              text: [med?.name, item.dosage, item.frequency, `${item.duration_days}d`, item.instructions]
                .filter(Boolean)
                .join(' · '),
            })),
          }
        : {}),
      ...(rx.notes ? { note: [{ text: rx.notes }] } : {}),
    };
  });

  const labReports = ((labReportsRes.error ? [] : labReportsRes.data) ?? []) as LabReportFhirRow[];
  const diagnosticReportResources = labReports.map((rep) => {
    const testMeta = Array.isArray(rep.lab_tests) ? rep.lab_tests[0] : rep.lab_tests;
    const summaryVal =
      typeof rep.result_json?.summary === 'string'
        ? rep.result_json.summary
        : typeof rep.result_json?.value === 'string'
          ? rep.result_json.value
          : undefined;
    return {
      resourceType: 'DiagnosticReport',
      id: rep.id,
      identifier: [{ system: 'https://medsphere.ai/lab-report', value: rep.report_code }],
      status: 'final',
      category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0074', code: 'LAB' }] }],
      code: {
        ...(testMeta?.code
          ? { coding: [{ system: 'https://medsphere.ai/lab-tests', code: testMeta.code, display: testMeta.name }] }
          : {}),
        text: testMeta?.name ?? rep.report_code,
      },
      subject: { reference: `Patient/${userId}` },
      effectiveDateTime: rep.delivered_at ?? rep.created_at,
      ...(summaryVal ? { conclusion: summaryVal } : {}),
    };
  });

  const allResources = [
    patientResource,
    ...observationResources,
    ...immunizationResources,
    ...medicationRequestResources,
    ...diagnosticReportResources,
  ];

  const entries = allResources.map((resource) => ({
    fullUrl: `urn:uuid:${resource.id}`,
    resource,
  }));

  return jsonResponse(req, {
    resourceType: 'Bundle',
    id: crypto.randomUUID(),
    type: 'collection',
    timestamp: new Date().toISOString(),
    total: entries.length,
    entry: entries,
  });
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== 'POST' && req.method !== 'GET') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse(req, { error: 'Missing Authorization header' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    if (!supabaseUrl || !anonKey) {
      return jsonResponse(req, { error: 'FHIR gateway is not configured' }, 503);
    }

    const supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return jsonResponse(req, { error: 'Unauthorized' }, 401);
    }

    if (req.method === 'GET') {
      const url = new URL(req.url);
      const actionParam = url.searchParams.get('action');
      const isEverythingPath = url.pathname.endsWith('/$everything') || url.pathname.endsWith('/fhir-gateway');
      if (actionParam && actionParam !== 'export_bundle') {
        return jsonResponse(req, { error: 'Unsupported GET action' }, 400);
      }
      if (!isEverythingPath && actionParam !== 'export_bundle') {
        return jsonResponse(req, { error: 'Unsupported FHIR GET path' }, 404);
      }
      return await assembleCallerBundle(req, supabase, user.id);
    }

    const rawPayload = await req.json().catch(() => null);
    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      return jsonResponse(req, { error: 'Invalid JSON or payload structure' }, 400);
    }

    const payload = rawPayload as FhirGatewayPayload;
    if (payload.action === 'export_bundle') {
      return await assembleCallerBundle(req, supabase, user.id);
    }

    const resourceType =
      typeof payload.resourceType === 'string' ? payload.resourceType.trim() : '';
    if (!resourceType || !ALLOWED_FHIR_RESOURCE_TYPES.has(resourceType)) {
      return jsonResponse(req, { error: 'Unsupported or missing FHIR resourceType' }, 400);
    }

    if (resourceType === 'Bundle') {
      if (!Array.isArray(payload.entry)) {
        return jsonResponse(req, { error: 'Bundle entry array is required' }, 400);
      }
      if (payload.entry.length > MAX_BUNDLE_ENTRIES) {
        return jsonResponse(req, { error: `Bundle exceeds maximum batch size (${MAX_BUNDLE_ENTRIES})` }, 400);
      }
    }

    // Helper to forward to Google Cloud Healthcare FHIR store when configured
    const gcpProject = Deno.env.get('GCP_PROJECT_ID');
    const location = Deno.env.get('GCP_LOCATION') || 'us-central1';
    const dataset = Deno.env.get('GCP_DATASET') || 'medsphere';
    const fhirStore = Deno.env.get('GCP_FHIR_STORE') || 'primary';
    const gcpToken = Deno.env.get('GCP_BEARER_TOKEN');
    const gcpConfigured = Boolean(gcpProject && gcpToken);

    const forwardToGcp = async (): Promise<Response | null> => {
      if (!gcpConfigured || !gcpProject || !gcpToken) return null;
      const gcpPathSuffix = resourceType === 'Bundle' ? '/fhir' : `/fhir/${encodeURIComponent(resourceType)}`;
      const gcpUrl =
        `https://healthcare.googleapis.com/v1/projects/${encodeURIComponent(gcpProject)}` +
        `/locations/${encodeURIComponent(location)}` +
        `/datasets/${encodeURIComponent(dataset)}` +
        `/fhirStores/${encodeURIComponent(fhirStore)}` +
        gcpPathSuffix;

      const gcpResponse = await fetch(gcpUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${gcpToken}`,
          'Content-Type': 'application/fhir+json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      });

      if (!gcpResponse.ok) {
        console.error('GCP Healthcare API error status:', gcpResponse.status);
        return jsonResponse(req, { error: 'Upstream FHIR store rejected payload' }, 502);
      }
      return null;
    };

    // Persist FHIR Observation (single or Bundle batch) into Postgres FIRST, then forward to GCP if configured
    if (resourceType === 'Observation') {
      const { recordId, error } = await persistObservation(supabase, payload);
      if (error) {
        return jsonResponse(req, { error: 'Failed to store FHIR observation' }, 400);
      }
      const gcpErr = await forwardToGcp();
      if (gcpErr) return gcpErr;
      return jsonResponse(req, {
        success: true,
        recordId,
        forwarded: gcpConfigured,
        message: 'FHIR payload ingested successfully',
      });
    }

    if (resourceType === 'Bundle') {
      const entries = payload.entry as FhirBundleEntryInput[];
      const recordIds: string[] = [];

      for (const item of entries) {
        if (!item || typeof item !== 'object') continue;
        const resource = item.resource;
        if (!resource || typeof resource !== 'object' || Array.isArray(resource)) continue;
        const entryResource = resource as FhirObservationPayload;
        if (entryResource.resourceType === 'Observation') {
          const { recordId, error } = await persistObservation(supabase, entryResource);
          if (error) {
            return jsonResponse(req, { error: 'Failed to store FHIR observation in Bundle' }, 400);
          }
          if (recordId) recordIds.push(recordId);
        }
      }

      const gcpErr = await forwardToGcp();
      if (gcpErr) return gcpErr;

      return jsonResponse(req, {
        success: true,
        recordId: recordIds[0] ?? null,
        recordIds,
        ingestedCount: recordIds.length,
        forwarded: gcpConfigured,
        message: 'FHIR Bundle ingested successfully',
      });
    }

    if (!gcpConfigured) {
      return jsonResponse(
        req,
        {
          error: `Direct persistence for FHIR ${resourceType} requires an upstream FHIR store; Observation and Bundle are supported locally.`,
        },
        501,
      );
    }

    const gcpErr = await forwardToGcp();
    if (gcpErr) return gcpErr;

    return jsonResponse(req, {
      success: true,
      forwarded: true,
      recordId: null,
      message: 'FHIR payload forwarded to upstream store',
    });
  } catch (error) {
    console.error('FHIR Gateway error:', error instanceof Error ? error.name : 'unknown');
    return jsonResponse(req, { error: 'FHIR gateway request failed' }, 500);
  }
});
