# AegisRAG v0.4 — Medical Phase 1 REST API Contract

All endpoints (except `GET /v1/health` and `/widget/*`) require `x-aegis-key: <AEGIS_API_KEY>` or `Authorization: Bearer <AEGIS_API_KEY>` when `AEGIS_API_KEY` is configured on the server.

---

## 1. Health & Engine Capabilities
`GET /v1/health`

Response `200 OK`:
```json
{
  "status": "ok",
  "engine": "AegisRAG v0.4 (C17 + C++20 Hybrid v3 + Rust Axum + PubMedBERT Candle + Medical Phase 1)",
  "embedding_dim": 768,
  "embedding_backend": "pubmedbert-candle-768",
  "doctors_backend": "local-sqlite-directory",
  "total_indexed_chunks": 65420
}
```

---

## 2. Multi-Turn Clinical Intake Sessions

### Create Session
`POST /v1/medical/sessions`

Request body (optional):
```json
{
  "initial_message": "Tightness in my chest when walking uphill",
  "intake_patch": {
    "age": 54,
    "biological_sex": "male"
  }
}
```
Response `200 OK`: `SessionSnapshot` (`session_id`, `status`, `progress_pct`, `intake_state`, `missing_fields`, `turns`).

### Get Session History
`GET /v1/medical/sessions/{session_id}`

### Submit Clinical Turn
`POST /v1/medical/sessions/{session_id}/turn`

Request body:
```json
{
  "message": "Lasted 2 days, moderate 6/10, mild shortness of breath, taking metformin",
  "intake_patch": {
    "age": 54,
    "biological_sex": "male",
    "duration": "2 days",
    "severity": 6,
    "associated_symptoms": ["mild shortness of breath"],
    "medical_history_and_meds": "type 2 diabetes, metformin"
  },
  "dataset_id": "medical_kb",
  "top_k": 5,
  "min_dense_score": 0.35,
  "min_sparse_score": 0.8,
  "strictness": "drop_ungrounded",
  "telehealth_only": false
}
```

Response `200 OK` (`MedicalTurnResponse`):
- `status`: `"NEEDS_INTAKE"` | `"EMERGENCY_ESCALATION"` | `"TRIAGE_COMPLETE"` | `"EVIDENCE_ONLY_LLM_UNAVAILABLE"`
- `urgency`: `"emergency"` | `"urgent"` | `"routine"` | `"self_care_info"`
- `progress_pct`: `0..100`
- `missing_fields`: remaining mandatory keys (`chief_complaint`, `age`, `biological_sex`, `duration`, `severity`, `associated_symptoms`, `medical_history_and_meds`)
- `assistant_message`: next clinical intake question, urgent warning, or grounded summary
- `triage`: `{ urgency, emergency_triggered, matched_red_flags, emergency_instructions, recommended_specialties }`
- `verified_answer`: `VerifiedAnswer` (compatible directly with `POST /v1/agent/export`)
- `matched_doctors`: `DoctorMatch[]` with open `available_slots[]`
- `llm_calls_used`: `0` on emergency escalation / intake steps / abstention; at most `1` on complete triage
- `disclaimer`: non-diagnostic medical notice

---

## 3. Written Lab & Radiology Report OCR
`POST /v1/medical/reports/extract`

Supports:
1. **`multipart/form-data`** (recommended): fields `file` (PDF/PNG/JPEG/BMP/TIFF up to 20 MB) and optional `session_id`
2. **`application/json`**: `{ "filename": "lab.png", "content_base64": "...", "session_id": "..." }`

Response `200 OK`:
```json
{
  "report": {
    "filename": "lab_panel.png",
    "file_kind": "png",
    "extraction_method": "windows_winrt_ocr",
    "extracted_text": "...",
    "char_count": 312,
    "highlights": {
      "impression_lines": [],
      "abnormal_labs": ["HbA1c: 9.4 % HIGH"],
      "critical_flags": [],
      "recommended_specialties": [
        { "specialty": "Endocrinology", "score": 30, "reason": "...", "icd10_hints": ["E11 Type 2 Diabetes"] }
      ]
    }
  },
  "attached_to_session": true
}
```

---

## 4. Live Doctor Matching & Atomic Slot Booking

### List Available Doctors
`GET /v1/medical/doctors?specialty=Endocrinology&telehealth_only=true&limit=6`

### Book Appointment Slot
`POST /v1/medical/appointments/book`
```json
{
  "slot_id": "doc_endo_01_slot_1",
  "session_id": "med_...",
  "patient_name": "Jane Doe",
  "patient_contact": "jane@example.com",
  "pre_visit_note": "HbA1c 9.4% review"
}
```
Returns `200 OK` on confirmation, `409 Conflict` if slot was already booked, or `404 Not Found` if invalid `slot_id`.

---

## 5. Pre-Visit Summary Export & Large PDF Upload
- `POST /v1/agent/export`: pass `{ "verified_answer": resp.verified_answer, "format": "pdf" | "docx" | "xlsx" | "latex" | "markdown" | "csv", "title": "..." }` (0 LLM calls).
- `POST /v1/datasets/{dataset_id}/ingest/pdf/upload`: `multipart/form-data` PDF upload up to `256 MB` (`file`, optional `source_id`, `max_bytes`, `overlap_bytes`).
- Legacy endpoints `/v1/datasets/{id}/ingest`, `/v1/datasets/{id}/ingest/pdf`, `/v1/datasets/{id}/ingest/sqlite`, `/v1/agent/query`, `/v1/agent/stream` remain unchanged.
