# AegisRAG v0.3 — Polyglot Zero-Hallucination RAG & Export Engine

AegisRAG is a multi-engine Retrieval-Augmented Generation system built across **C17**, **C++20**, and **Rust (Axum)** with strict zero-hallucination enforcement, native **PDF & SQLite connectors**, **LaTeX engineering formula formatting**, **multi-format binary exports (PDF, LaTeX PDF, DOCX, Excel XLSX, LaTeX `.tex`, Markdown, CSV)**, and dual deployment modes.

## Built-In Engines

1. **C17 Chunker (`engines/c_chunker/`)** — Zero-dependency `mmap` ingestion, UTF-8 safe splitting, Markdown heading breadcrumbs, PDF form-feed page tracking (`Page N`), JSONL/CSV/SQLite record-safe batching, deterministic FNV-1a 64-bit chunk IDs, and exact `[start_byte, end_byte]` spans.
2. **C++20 Hybrid Retriever (`engines/cpp_retriever/`)** — Multi-layer **HNSW** dense vector index + native **Okapi BM25** inverted index + **Reciprocal Rank Fusion (RRF)** + per-dataset tenant isolation + binary disk persistence via C FFI.
3. **Rust Axum Agent, Connectors, Formatter & Export Engine (`server/rust_agent/`)**:
   - **Connectors (`src/connectors.rs`):** Pure-Rust PDF page extractor (`lopdf`) and read-only SQLite table ingestion (`rusqlite` bundled).
   - **Zero-Hallucination Verifier (`src/verifier.rs`):** Pre-generation abstention gate, `temperature = 0.0` JSON contract preserving verbatim LaTeX equations, deterministic quote/chunk-ID/numeric/lexical audit (`zero_tolerance` or `drop_ungrounded`).
   - **Structural Formatter (`src/formatter.rs`):** Formats verified claims into `markdown` (inline `[1][2]` citations + `$...$`/`$$...$$` math), `latex` (complete `amsmath` + `booktabs` `.tex` document), `bullets`, `table`, or `plain`.
   - **Multi-Format Exporter (`src/exporter.rs` -> `POST /v1/agent/export`):** Generates downloadable **PDF** (`printpdf`), **LaTeX-compiled PDF** (`lualatex`/`pdflatex` with automatic fallback), **Word (`.docx` via `docx-rs`)**, **Excel (`.xlsx` via `rust_xlsxwriter` with 2 sheets: Citations + Per-Claim Audit)**, **LaTeX (`.tex`)**, **Markdown (`.md`)**, and **CSV**.
4. **Web UI & Dual Integration (`web/`)**:
   - `web/admin.html` (`/widget/admin.html`): Dataset ingestion, abstention sliders, KaTeX math rendering, per-claim audit inspector, and 7-format one-click export toolbar.
   - `web/aegis-widget.js`: Drop-in Shadow DOM `<aegis-rag-widget>` for any website.
   - `web/aegis-sdk.js`: Zero-dependency JS SDK (`ingest`, `ingestPdf`, `ingestSqlite`, `query`, `exportReport`).

## Quick Start

```bash
# 1. Compile & benchmark native C17 + C++20 engines
make test-native

# 2. Run Rust Axum server with your LLM API key (Gemini / OpenAI / Anthropic)
export LLM_PROVIDER=gemini
export LLM_API_KEY="YOUR_GEMINI_API_KEY"
export AEGIS_API_KEY="my-secret-agent-key"
cd server/rust_agent && cargo run --release
```

Open **`http://localhost:8080/widget/admin.html`** or export any verified response directly via API:
```bash
curl -X POST http://localhost:8080/v1/agent/export \
  -H "Content-Type: application/json" -H "x-aegis-key: my-secret-agent-key" \
  -d '{"verified_answer": <QUERY_RESPONSE_JSON>, "format": "xlsx", "title": "Verified Audit"}' \
  --output verified_report.xlsx
```
