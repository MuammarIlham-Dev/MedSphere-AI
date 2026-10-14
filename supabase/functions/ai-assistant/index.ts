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
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing Authorization header" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 401
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 401
      });
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();
    const callerRole = profile?.role ?? "citizen";

    const { task, payload } = await req.json().catch(() => ({}));
    if (!task) {
      return new Response(JSON.stringify({ error: "Missing task" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 400,
      });
    }

    // Role-based access control per AI task
    if (task === "summarize_timeline" && !["doctor", "hospital", "admin", "super_admin", "citizen"].includes(callerRole)) {
      return new Response(JSON.stringify({ error: "Forbidden for role" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 403,
      });
    }
    if (task === "forecast_demand" && !["hospital", "blood_bank", "government", "admin", "super_admin"].includes(callerRole)) {
      return new Response(JSON.stringify({ error: "Forbidden: demand forecasting requires operational authority" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 403,
      });
    }
    if (task === "research_insights" && !["researcher", "government", "admin", "super_admin"].includes(callerRole)) {
      return new Response(JSON.stringify({ error: "Forbidden: research insights require researcher or public-health authority" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 403,
      });
    }

    // 1. Direct integration with custom MedSphere AI Agent (RAG & safety pipeline)
    const customAgentUrl = Deno.env.get("MEDSPHERE_AI_AGENT_URL");
    const customAgentKey = Deno.env.get("MEDSPHERE_AI_AGENT_KEY");

    if (customAgentUrl) {
      const agentRes = await fetch(customAgentUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(customAgentKey ? { Authorization: `Bearer ${customAgentKey}` } : {}),
          "X-User-Id": user.id,
        },
        body: JSON.stringify({ task, payload, userId: user.id }),
      });

      if (agentRes.ok) {
        const agentData = await agentRes.text();
        return new Response(agentData, {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      console.warn("Custom MedSphere AI Agent returned non-200. Falling back to local triage pipeline.", agentRes.status);
    }

    // 2. Local fallback pipeline using Gemini with medical safety guardrails
    const apiKey = Deno.env.get("AI_API_KEY");
    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "AI service not configured (neither custom agent nor API key present)" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 500 }
      );
    }

    let systemInstruction = "";
    let userPrompt = "";

    if (task === "symptom_check") {
      systemInstruction = `You are an AI medical assistant for MedSphere AI. Your role is to provide informational symptom guidance based on user input. 
CRITICAL RULES:
1. You MUST explicitly state that you are an AI and your guidance is NOT a medical diagnosis.
2. Provide a structured response with possible causes and recommended next steps.
3. Keep it empathetic but clinical and objective.
4. ESCALATE TO EMERGENCY SERVICES IMMEDIATELY if symptoms indicate life-threatening conditions (e.g., severe chest pain, difficulty breathing, stroke symptoms).
5. DO NOT fabricate citations, false diagnoses, or unsubstantiated claims. Base responses on established medical triage protocols.
6. Output in JSON format with fields: "guidance" (markdown string), "confidence" (High, Medium, or Low), and "disclaimer" (boolean true).`;

      const symptoms = String(payload?.symptoms || "").substring(0, 500);
      const duration = String(payload?.duration || "").substring(0, 100);
      const severity = String(payload?.severity || "").substring(0, 100);

      // Safely parse or format multi-turn history without mid-JSON string truncation
      let formattedHistory = "None";
      if (Array.isArray(payload?.history)) {
        formattedHistory = payload.history
          .slice(-10)
          .map((m: any) => `${m?.role === "ai" ? "Assistant" : "Patient"}: ${String(m?.content || "").slice(0, 300)}`)
          .join("\n");
      } else if (typeof payload?.history === "string" && payload.history.trim()) {
        try {
          const parsed = JSON.parse(payload.history);
          if (Array.isArray(parsed)) {
            formattedHistory = parsed
              .slice(-10)
              .map((m: any) => `${m?.role === "ai" ? "Assistant" : "Patient"}: ${String(m?.content || "").slice(0, 300)}`)
              .join("\n");
          } else {
            formattedHistory = payload.history.slice(0, 2000);
          }
        } catch {
          formattedHistory = payload.history.slice(0, 2000);
        }
      }

      userPrompt = `User is experiencing the following:
Symptoms: ${symptoms}
Duration: ${duration}
Severity: ${severity}
Conversation History:
${formattedHistory}
Please provide guidance as JSON.`;
    } else if (task === "summarize_timeline") {
      const records = Array.isArray(payload?.records) ? payload.records.slice(0, 50) : [];
      const serialized = JSON.stringify(records, null, 2);
      if (serialized.length > 24000) {
        throw new Error("Timeline payload exceeds maximum allowed size (24 KB)");
      }
      systemInstruction = `You are a medical record summarizer. You take a list of chronological medical events and summarize them into a concise, easy-to-read chronological overview for a doctor.
Output in JSON format with a single field: "summary" (markdown string).`;
      userPrompt = `Please summarize the following patient history:\n${serialized}`;
    } else if (task === "forecast_demand") {
      const history = Array.isArray(payload?.history) ? payload.history.slice(0, 90) : [];
      const serialized = JSON.stringify(history, null, 2);
      if (serialized.length > 16000) {
        throw new Error("Forecast history payload exceeds maximum allowed size (16 KB)");
      }
      systemInstruction = `You are a healthcare logistics AI. Analyze the historical usage data and predict demand for the next 7 days.
Output in JSON format with fields: "forecast" (markdown string explaining the trend) and "confidence" (High, Medium, or Low).`;
      userPrompt = `Historical data: ${serialized}\nProvide the forecast.`;
    } else if (task === "research_insights") {
      if (!Array.isArray(payload?.cohort) || payload.cohort.length > 500) {
        throw new Error("A cohort array with at most 500 aggregate rows is required");
      }
      systemInstruction = `You are a public-health research assistant. Analyze only the supplied aggregate cohort rows. Never infer individual patient details or claim causation. Clearly qualify uncertainty.
Return a JSON array of at most four objects with fields: "title" (string), "summary" (string), "confidence" (integer 0-100), and "tags" (array of short strings).`;
      userPrompt = `Analyze these k-anonymous aggregate cohort rows and suggest research hypotheses:\n${JSON.stringify(payload.cohort, null, 2)}`;
    } else {
      throw new Error(`Unknown task: ${task}`);
    }

    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemInstruction }] },
          contents: [{ parts: [{ text: userPrompt }] }],
          generationConfig: { response_mime_type: "application/json" }
        }),
      }
    );

    if (!response.ok) {
      const err = await response.text();
      console.error("LLM Error:", err);
      throw new Error("Failed to generate AI response");
    }

    const data = await response.json();
    const textOutput = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!textOutput) {
      throw new Error("Empty response from LLM");
    }

    return new Response(textOutput, {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    console.error("Function error:", error);
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
});
