# MedSphere AI

National Intelligent Public Health, Clinical Care, and Emergency Response Platform built with React 19, TypeScript, Tailwind CSS, Supabase (PostgreSQL + RLS + Deno Edge Functions), Ably Realtime, Daily.co Telemedicine, and HL7 FHIR R4 interoperability.

## Architecture Overview

- **Frontend (`src/`):** Vite + React 19 + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), TanStack Query v5, Zustand, React Hook Form + Zod, Chart.js, and `vite-plugin-pwa` (Workbox offline fallback with zero runtime PHI caching).
- **Database (`supabase/migrations/`):** 44 incremental PostgreSQL migrations (`0001`–`0044`) enforcing Row-Level Security (RLS), `SECURITY DEFINER` RPCs with explicit `SET search_path = public`, role-escalation protections, k-anonymous (`k >= 5`) research cohort queries, and immutable audit logging.
- **Edge Functions (`supabase/functions/`):** Deno v2 functions for least-privilege Ably token scoping (`ably-token`, `emergency-ably-token`, `blood-ably-token`), authorized event publishing (`emergency-ably-event`, `blood-ably-event`), Daily.co telemedicine rooms (`daily-room`), AI clinical/research assistant (`ai-assistant`), HL7 FHIR R4 gateway (`fhir-gateway`), short-lived signed lab PDF URLs (`lab-report-document`), and emergency dispatch escalation (`emergency-escalation`).

## Supported Platform Roles

| Role | Workspace Route | Core Capabilities |
|---|---|---|
| `citizen` | `/app/citizen` | Directory & booking, dependents, EHR & document vault, lab ordering, Rx sharing, billing/claims, offline Medical ID, SOS |
| `doctor` | `/app/doctor` | Patient EHR & clinical safety CDS, SOAP notes + AI scribe, schedules, telemedicine, refill approvals |
| `hospital` | `/app/hospital` | Bed capacity & ER diversion, inpatient admission/transfer/discharge, OR/OT scheduler, clinical queue, blood & lab integration |
| `laboratory` | `/app/laboratory` | Specimen barcode tracking, structured results, versioned amendments, instrument QC logs, signed report PDFs |
| `pharmacy` | `/app/pharmacy` | Consent-scoped Rx fulfillment, allergy CDS, batch expiry alerts, substitution requests, stock inventory |
| `blood_bank` | `/app/blood` | Component bag inventory, TTI reactive auto-quarantine, donor deferrals, life-saving broadcasts, hospital commitments |
| `organ_authority` | `/app/organ` | Donor/recipient registries, HLA crossmatching, MELD urgency, cold-ischemia countdowns, custody transit logs |
| `emergency_operator` | `/app/emergency-dispatch` | Live SOS queue, nearest-ambulance dispatch, ER hospital assignment, multi-agency escalation |
| `ambulance_driver` | `/app/ambulance` | Mission acceptance, live GPS telemetry over scoped Ably channels, patient Emergency Medical ID, directions |
| `emergency_responder` | `/app/agency-response` | Fire, Police, EMS, and Rescue agency dispatch acknowledgment and on-scene status updates |
| `government` | `/app/gov` | Server-computed anonymized national health metrics, blood inventory, regional bed occupancy |
| `researcher` | `/app/research` | Ethics proposal submission, k-anonymous (`k >= 5`) cohort explorer, CSV export, AI insights |
| `admin` / `super_admin` | `/app/admin` | Facility/doctor/role verification, fleet & agency governance, payment/claim/GDPR compliance, RBAC, audit logs |

## Local Development Setup

### Prerequisites
- Node.js `>= 22.14.0` and `pnpm` (`v10` / `v11`)
- Supabase CLI (`supabase`) and Docker (for local database migrations & RLS integration tests)
- Deno `v2.x` (for Edge Function checks and tests)

### 1. Install Dependencies & Configure Environment
```bash
pnpm install
cp .env.example .env
```
Populate `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env` (plus optional `VITE_TURNSTILE_SITE_KEY`). Never place server secrets (`SUPABASE_SERVICE_ROLE_KEY`, `ABLY_API_KEY`, `DAILY_API_KEY`, `AI_API_KEY`, `EMERGENCY_ESCALATION_SECRET`) in `.env` or client code; set them via `supabase secrets set`.

### 2. Run Locally
```bash
pnpm dev
```

### 3. Local Supabase & Edge Functions
```bash
supabase start
supabase db reset --local --no-seed
supabase db lint --local --level error --fail-on error
```

### 4. Vercel Deployment (`https://med-sphere-ai.vercel.app`)
- **Vercel Environment Variables (Build-time):** Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (plus optional `VITE_TURNSTILE_SITE_KEY` and `VITE_APP_NAME`) in **Vercel -> Project Settings -> Environment Variables**, then redeploy. Omitting `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` causes `src/lib/env.ts` to fail fast at boot with a blank page.
- **Hosted Supabase Edge Function CORS:** Set the allowed frontend origin secret:
  ```bash
  supabase secrets set APP_ORIGIN=https://med-sphere-ai.vercel.app
  ```
- **Hosted Supabase Auth URLs:** In **Supabase Dashboard -> Authentication -> URL Configuration**, set **Site URL** to `https://med-sphere-ai.vercel.app` and add `https://med-sphere-ai.vercel.app`, `https://med-sphere-ai.vercel.app/app`, and `https://med-sphere-ai.vercel.app/reset` to **Redirect URLs**.

## Verification & Testing Commands

| Check | Command |
|---|---|
| TypeScript check | `pnpm run typecheck` |
| ESLint | `pnpm run lint` |
| Unit tests & coverage | `pnpm exec vitest run --coverage` |
| Production build | `pnpm run build` |
| Playwright E2E smoke & PWA suite | `pnpm run test:e2e` |
| Edge Function checks & tests | `deno check supabase/functions/**/*.ts && deno test --allow-env supabase/functions/_shared/*.test.ts` |
| DB RLS integration tests (with `SUPABASE_DB_URL`) | `pnpm exec vitest run src/tests/integration/*.db.test.ts` |

## Security & Privacy Invariants

- **Strict CSP (`public/_headers`):** Zero inline `<script>` tags; `/offline.html` loads `/offline.js` externally and caches only non-secret emergency Medical ID data (`full_name`, `digital_health_id`, `blood_group`, allergies, chronic conditions, ICE contacts), which is cleared on sign-out and session expiry.
- **Least-Privilege AuthZ:** Professional signups default to `citizen` until verified by an administrator; payment settlements for cash/insurance require admin verification; PII is redacted before external LLM prompts in `ai-assistant`.
- **No PHI in Logs:** Client logging routes through `src/lib/logger.ts`, scrubbing emails, phones, Digital Health IDs, tokens, and connection strings.
