// @ts-nocheck
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const payload = await req.json().catch(() => null);
    if (!payload || typeof payload !== 'object') {
      return new Response(JSON.stringify({ error: 'Invalid JSON or payload structure' }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    // Optional Google Cloud Healthcare FHIR store forwarding
    const gcpProject = Deno.env.get('GCP_PROJECT_ID');
    const location = Deno.env.get('GCP_LOCATION') || 'us-central1';
    const dataset = Deno.env.get('GCP_DATASET') || 'medsphere';
    const fhirStore = Deno.env.get('GCP_FHIR_STORE') || 'primary';
    const gcpToken = Deno.env.get('GCP_BEARER_TOKEN');

    if (gcpProject && gcpToken && payload.resourceType) {
      const gcpUrl = `https://healthcare.googleapis.com/v1/projects/${gcpProject}/locations/${location}/datasets/${dataset}/fhirStores/${fhirStore}/fhir/${payload.resourceType}`;
      const gcpResponse = await fetch(gcpUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${gcpToken}`,
          'Content-Type': 'application/fhir+json'
        },
        body: JSON.stringify(payload)
      });

      if (!gcpResponse.ok) {
        console.error("GCP Healthcare API error:", await gcpResponse.text());
      }
    }

    // Persist FHIR Observation into partitioned medical_records via SECURITY DEFINER RPC
    let recordId: string | null = null;
    if (payload.resourceType === 'Observation') {
      const display = payload.code?.coding?.[0]?.display || 'Wearable vital sign recorded';
      const val = payload.valueQuantity?.value;
      const unit = payload.valueQuantity?.unit || '';
      const code = payload.code?.coding?.[0]?.code || 'observation';

      const { data, error: rpcError } = await supabase.rpc('ingest_fhir_observation', {
        p_title: display,
        p_notes: val !== undefined ? `Value: ${val} ${unit}`.trim() : 'FHIR Observation ingested',
        p_vitals: val !== undefined ? { [code]: `${val} ${unit}`.trim() } : {},
      });

      if (rpcError) throw rpcError;
      recordId = data;
    }

    return new Response(
      JSON.stringify({ success: true, recordId, message: 'FHIR payload ingested successfully' }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    console.error("FHIR Gateway error:", error);
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
});
