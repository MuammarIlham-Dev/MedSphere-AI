# Agent Integration Instructions — AegisRAG Medical Phase 1 → Medicare Website Repo

Read this file **first** if you are an AI coding agent integrating `aegis-rag` into the Medicare healthcare website repository.

---

## 1. Architecture Summary

`aegis-rag` runs as an isolated native backend service (Rust Axum + C17 deterministic chunker + C++20 HNSW/BM25 hybrid retriever v3 + in-process `NeuML/pubmedbert-base-embeddings` via `candle`) alongside Medicare's existing web frontend and database.

- **Local engines handle 100% of:** PDF/image report OCR (`ocr.rs`), deterministic clinical red-flag screening & specialty routing (`triage.rs`), multi-turn patient intake state machine (`intake.rs`), PubMedBERT 768-dim neural embedding (`embedder.rs`), hybrid search & off-topic blocking (`aegis_retriever.cpp`), hallucination auditing (`verifier.rs`), doctor matching (`doctors.rs`), and PDF/DOCX pre-visit exports (`exporter.rs`).
- **The LLM (`llm.rs`) is called at most ONCE per completed clinical turn** — only after emergency screening and mandatory intake pass, and only grounded against retrieved chunks (`chunk_ids` + `verbatim_quote`). If no LLM API key or quota is configured, the engine degrades gracefully to `EVIDENCE_ONLY_LLM_UNAVAILABLE` with verified literature excerpts and matched doctors.

---

## 2. Quick-Start Checklist for the Medicare Repo Agent

### Step 1 — Prerequisites & Build
1. Verify toolchains in the deployment environment:
   - `rustc` / `cargo` (stable; on Windows GNU/MinGW, `candle` compiles with zero C/C++ ONNX issues)
   - `gcc` (C17) & `g++` (C++20)
   - `python3` (`torch`, `transformers`, `requests`) for downloading/embedding open datasets (optional if using `--rust-embed`)
2. Configure environment variables:
   ```sh
   cp server/rust_agent/.env.example server/rust_agent/.env
   ```
   Edit `server/rust_agent/.env`:
   - Generate a strong `AEGIS_API_KEY` (never expose this key in browser client bundles — proxy via Medicare backend/API routes!).
   - Set `LLM_PROVIDER` (`gemini` | `openai` | `anthropic` | `openai_compatible`) and `LLM_API_KEY`.
   - Set `AEGIS_EMBED_MODEL_DIR=../../models/pubmedbert-base-embeddings`.
   - Set `MEDICARE_DOCTORS_API_URL` and `MEDICARE_DOCTORS_API_KEY` to connect your live Medicare doctor directory (or leave empty to test with the built-in SQLite starter directory at `./data/medicare_doctors.db`).

3. Build & test native + Rust engines:
   ```sh
   make test-native
   cd server/rust_agent
   cargo test
   cargo build --release
   ```

### Step 2 — Model & Medical Dataset Setup
See [docs/DATASET_AND_MODEL_SETUP.md](docs/DATASET_AND_MODEL_SETUP.md). Summary:
```sh
python scripts/ingest_medical_datasets.py --all
```
This downloads `NeuML/pubmedbert-base-embeddings` (`418 MB`), official **NIH MedlinePlus**, **WHO Clinical Triage Protocols**, and **NCBI StatPearls**, chunks with C17 semantics, embeds 768-dim PubMedBERT vectors, and compiles `server/rust_agent/data/medical_index.bin` (`0xAE615003u` HNSW v3 format for fast cold restarts).

### Step 3 — Start AegisRAG Service
Run from `server/rust_agent/`:
```sh
./target/release/aegis-rag-server
```
Confirm readiness:
`GET http://localhost:8080/v1/health` → check `"status": "ok"`, `"embedding_backend": "pubmedbert-candle-768"`, and `"total_indexed_chunks" > 0`.

### Step 4 — Wire Into Medicare's Backend & Frontend
1. **Security boundary (`SG-6`):** Proxy `/api/medical/*` from Medicare's Node/Next.js/Python backend to `http://127.0.0.1:8080/v1/medical/*`, injecting `x-aegis-key` server-side so `AEGIS_API_KEY` never ships to client browsers.
2. **Client SDK:** Copy or import [web/aegis-sdk.js](web/aegis-sdk.js) (`AegisClient`) configured with `endpoint: '/api/aegis-proxy'` (pointing to your backend proxy) and use:
   - `startMedicalSession()` → `sendMedicalTurn(sessionId, ...)`
   - `extractMedicalReport(file, { sessionId })` for lab/radiology PDF/PNG/JPEG OCR
   - `listDoctors({ specialty, telehealthOnly })` and `bookAppointment(...)`
   - `exportReport(verifiedAnswer, { format: 'pdf' | 'docx' })`
3. **Reference UI:** Inspect [web/medical.html](web/medical.html) for accessible form validation (`:user-invalid` + synced `aria-invalid`/`aria-describedby`), native `<dialog>` booking confirmation, `role="alert"` red-flag escalation banner, and safe `.textContent` rendering.
4. **Live Medicare Doctor Adapter:** Implement the two endpoints documented in [docs/MEDICARE_INTEGRATION_GUIDE.md](docs/MEDICARE_INTEGRATION_GUIDE.md) (`GET /doctors/available` and `POST /appointments/book`) and set `MEDICARE_DOCTORS_API_URL`.

---

## 3. Do-Not-Skip Safety Rules
1. Read [docs/CLINICAL_SAFETY_AND_COMPLIANCE.md](docs/CLINICAL_SAFETY_AND_COMPLIANCE.md) before shipping.
2. Never present the assistant as diagnosing cancer or interpreting raw DICOM/X-ray/mammogram pixel images in Phase 1 — restrict uploads to **written lab & radiology reports**.
3. Keep the permanent clinical disclaimer visible and preserve the `EMERGENCY_ESCALATION` UI state so red-flag symptoms immediately display emergency numbers without waiting on an LLM call.
4. See [docs/API_CONTRACT.md](docs/API_CONTRACT.md) for every request/response JSON schema.
