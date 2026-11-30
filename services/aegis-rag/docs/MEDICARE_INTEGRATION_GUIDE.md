# Medicare Healthcare Website Integration Guide

This guide explains how Medicare's frontend, backend API gateway, and scheduling database integrate with **AegisRAG v0.4 — Medical Phase 1**.

---

## 1. Recommended Deployment Topology

Run `aegis-rag-server` on an internal private port/network (e.g., `http://127.0.0.1:8080` or `http://aegis-rag:8080` inside Docker Compose) **behind Medicare's authenticated web backend**:

```
Patient Browser (Medicare React / Next.js / HTML UI)
        │  Cookie / Session Auth (never sees AEGIS_API_KEY)
        ▼
Medicare Backend API Proxy (/api/medical/*)
        │  Adds x-aegis-key: <AEGIS_API_KEY> + patient user ID
        ▼
AegisRAG v0.4 Native Service (127.0.0.1:8080)
  ├── Local PubMedBERT Candle (768-dim) + C++20 HNSW v3 + C17 Chunker
  ├── Emergency Red-Flag Gate & Intake State Machine (SQLite)
  ├── Lab / Radiology Report OCR (PDF + WinRT / Tesseract)
  └── Live Doctor Adapter ──► Calls Medicare's Live Scheduling API
```

### Why Proxy Through Medicare's Backend?
- Keeps `AEGIS_API_KEY` and `LLM_API_KEY` strictly on the server (`SG-6`).
- Ties each `session_id` to Medicare's logged-in patient account (IDOR prevention).
- Lets Medicare persist appointment confirmations directly alongside patient EHR records.

---

## 2. Connecting Medicare's Live Doctor & Slot Database

Set these two environment variables in `server/rust_agent/.env`:
```env
MEDICARE_DOCTORS_API_URL=https://api.your-medicare-site.internal/v1
MEDICARE_DOCTORS_API_KEY=your_internal_service_token
```

AegisRAG (`src/doctors.rs`) will call two endpoints on `MEDICARE_DOCTORS_API_URL` with `Authorization: Bearer <MEDICARE_DOCTORS_API_KEY>`:

### Expected Endpoint 1: `GET {MEDICARE_DOCTORS_API_URL}/doctors/available`
Query parameters sent by AegisRAG:
- `specialty` (optional URL-encoded string matching one of the 14 specialties below)
- `telehealth` (`true` when patient prefers telehealth)
- `limit` (integer `1..25`)

Expected JSON array (`DoctorMatch[]`):
```json
[
  {
    "doctor_id": "doc_101",
    "full_name": "Dr. Elena Rostova",
    "credentials": "MD, FACC",
    "specialty": "Cardiology",
    "clinic_name": "Medicare Heart Institute",
    "clinic_city": "Boston, MA",
    "telehealth_available": true,
    "languages": ["English", "Spanish"],
    "consultation_fee_usd": 140,
    "rating": 4.9,
    "available_slots": [
      {
        "slot_id": "slot_9921",
        "starts_at": "2026-12-01T14:00:00Z",
        "ends_at": "2026-12-01T14:30:00Z",
        "mode": "telehealth",
        "status": "available"
      }
    ]
  }
]
```

### Expected Endpoint 2: `POST {MEDICARE_DOCTORS_API_URL}/appointments/book`
Request JSON sent by AegisRAG:
```json
{
  "slot_id": "slot_9921",
  "session_id": "med_...",
  "patient_name": "Jane Doe",
  "patient_contact": "jane@example.com",
  "pre_visit_note": "Summary snippet..."
}
```
Return HTTP `200` with `BookAppointmentResponse` on success, `409 Conflict` if the slot was taken concurrently, or `404 Not Found` if `slot_id` is invalid.

### Canonical Specialty Strings Used by `src/triage.rs`
Ensure Medicare's specialty taxonomy maps to (or includes substring matches for) these names:
`Cardiology`, `Pulmonology`, `Neurology`, `Gastroenterology`, `Oncology / Breast Surgery`, `Endocrinology`, `Nephrology & Urology`, `Dermatology`, `Obstetrics & Gynecology`, `Orthopedics`, `Psychiatry`, `Infectious Disease`, `Emergency Medicine`, `Internal Medicine / Primary Care`.

---

## 3. UI Integration Options

### Option A: Embed via JavaScript SDK (`web/aegis-sdk.js`)
Use `AegisClient` methods (`startMedicalSession`, `sendMedicalTurn`, `extractMedicalReport`, `listDoctors`, `bookAppointment`, `exportReport`) inside your React/Next.js/Vue components. Point `endpoint` to your Medicare `/api/aegis` reverse proxy.

### Option B: Adapt [web/medical.html](../web/medical.html)
`web/medical.html` is a production-accessible reference implementation featuring:
- Emergency `role="alert"` red-flag banner triggered automatically on `triage.emergency_triggered === true`
- Progressive clinical intake tracking (`<progress>` + missing fields + `Enter` IME safety)
- Post-interaction validation (`:user-invalid` + dynamic `aria-invalid` & `aria-describedby` sync)
- Native `<dialog>.showModal()` slot booking confirmation with backdrop scroll containment
- Zero-XSS `.textContent` rendering
