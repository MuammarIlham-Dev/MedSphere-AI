# Clinical Safety, Scope Boundaries & Compliance Checklist

**AegisRAG Medical Phase 1 is a Clinical Intake, Emergency Triage, and Doctor-Routing Assistant — NOT an autonomous diagnostic or prescription device.**

---

## 1. Mandatory Non-Negotiable Safety Guardrails

1. **Deterministic Red-Flag Filter Runs Before Any AI (`src/triage.rs`):**
   - Evaluates chest pain/ACS radiation, stroke FAST symptoms, airway/anaphylaxis, active hemorrhage/meningitis/obstetric emergencies, critical radiology report terms (`pneumothorax`, `pulmonary embolism`, `intracranial hemorrhage`, `BI-RADS 5`), and self-harm crises with `0` LLM calls.
   - Negation-aware clause matching avoids false alarms on statements like *"no chest pain, denies shortness of breath"* while escalating positive red flags immediately.
2. **Written Reports Only (No Raw Pixel Cancer Diagnosis in Phase 1):**
   - `src/ocr.rs` extracts text from **written lab panels and radiology reports** (PDF, PNG, JPEG, BMP, TIFF up to 20 MB).
   - Do **NOT** pass raw X-ray, mammogram, or MRI scan images to a general chat LLM to declare cancer present/absent. Raw imaging analysis requires dedicated, clinically validated DICOM vision models + licensed radiologist sign-off (Phase 2).
3. **Zero-Hallucination Citation Audit (`src/verifier.rs`):**
   - When an LLM synthesizes retrieved medical passages, it must return atomic `claims[]` bound to valid `chunk_ids` and exact `verbatim_quote` substrings from the retrieved corpus.
   - Any fabricated number, missing citation, or invalid chunk ID is dropped or rejected before display.
   - If no LLM key/quota is available, `src/intake.rs` safely falls back to `EVIDENCE_ONLY_LLM_UNAVAILABLE` and surfaces verified literature excerpts + matched human specialists without hallucinating prose.
4. **Always Route to a Licensed Human Clinician:**
   - Every complete triage turn pairs verified literature with ranked medical specialties and live bookable human doctor slots via `src/doctors.rs`.

---

## 2. Production Security Checklist for Medicare Launch

Before exposing Medicare's integration publicly:
- [ ] Put `aegis-rag-server` behind TLS (HTTPS) inside a private VPC/Docker network; never expose port `8080` directly to the public internet.
- [ ] Never embed `AEGIS_API_KEY` or `LLM_API_KEY` in client HTML/JS bundles — inject `x-aegis-key` only inside Medicare's authenticated server proxy.
- [ ] Restrict CORS (`allow_origin`) in `main.rs` from `Any` to your exact Medicare production origin(s).
- [ ] Enable disk encryption at rest for `./data/medical_sessions.db`, `./data/medicare_doctors.db`, and server logs, and apply HIPAA / GDPR / local data retention & deletion policies for PHI.
- [ ] Add Medicare user authentication checks so patient `A` cannot call `GET /v1/medical/sessions/{session_id}` for patient `B`.
- [ ] Have a licensed medical director review `src/triage.rs` red-flag rules and UI emergency disclaimers for your jurisdiction (e.g., local emergency telephone numbers).
