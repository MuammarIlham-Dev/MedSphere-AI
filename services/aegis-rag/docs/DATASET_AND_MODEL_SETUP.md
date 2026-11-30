# Medical Neural Model & Open-Access Datasets Setup

AegisRAG Phase 1 uses open-access, non-copyrighted medical knowledge bases + an in-process 768-dim biomedical neural embedding model (`NeuML/pubmedbert-base-embeddings`).

---

## 1. Local Neural Embedding Model (Pure Rust Candle)

- **Model:** `NeuML/pubmedbert-base-embeddings` (`BertModel`, `768` hidden size, L2-normalized mean pooling, Apache 2.0)
- **Runtime:** Pure Rust (`candle-core` + `candle-nn` + `candle-transformers` 0.11.1 + WordPiece tokenizer reading `vocab.txt`), running directly inside `aegis-rag-server` with zero Python runtime dependency in production.
- **Directory:** `models/pubmedbert-base-embeddings/` containing:
  - `config.json`
  - `vocab.txt`
  - `model.safetensors` (~418 MB)

Download manually or let the dataset script fetch them:
```sh
python scripts/ingest_medical_datasets.py --download-model-only
```

---

## 2. Recommended Open-Access Datasets Included in `scripts/ingest_medical_datasets.py`

| Dataset | License / Source | Role in Triage |
| :--- | :--- | :--- |
| **NCBI StatPearls (`NBK430685`)** | CC-BY 4.0 Open Access (`ftp.ncbi.nlm.nih.gov`) | ~9,000+ peer-reviewed disease articles (etiology, history/physical, evaluation, differentials, complications) |
| **NIH MedlinePlus Health Topics XML** | Public Domain (`medlineplus.gov/xml.html`) | ~1,000+ consumer-friendly summaries & lay-language synonyms bridging everyday patient descriptions to clinical terminology |
| **WHO Clinical Triage & ICD-10 Specialty Protocols** | Open Clinical Triage Reference | Structured emergency red-flag signs, primary care triage checklists, and symptom-to-specialty routing guidance |

---

## 3. Running Bulk Indexing

```sh
# 1. Download PubMedBERT + MedlinePlus + WHO + full StatPearls (~9,000+ articles in article digest mode):
python scripts/ingest_medical_datasets.py --all

# 2. Optional: deep per-section StatPearls chunking (best for GPU / overnight runs):
python scripts/ingest_medical_datasets.py --all --statpearls-mode deep --max-seq-len 256

# 3. Optional: ingest MedlinePlus + WHO only (~1 minute quick setup):
python scripts/ingest_medical_datasets.py --medlineplus --who

# 4. Optional: embed using pure-Rust aegis-rag-server.exe instead of PyTorch (no torch needed):
python scripts/ingest_medical_datasets.py --medlineplus --who --rust-embed
```

Output index: `server/rust_agent/data/medical_index.bin` (`0xAE615003u` HNSW v3 format — stores both vectors and HNSW graph edges so server restarts reload rapidly without rebuilding the graph).

---

## 4. Recommended Additional Phase 2 Datasets (Future Extensions)
- **Drug Labels / Dosages:** OpenFDA Structured Product Labeling (SPL) + RxNorm → ingest into SQLite via `/v1/datasets/{id}/ingest/sqlite`.
- **Written Radiology & Imaging Models (Phase 2 only with clinician oversight):** MIMIC-CXR / IU X-Ray (chest X-rays + radiologist reports), VinDr-Mammo / CBIS-DDSM (mammograms with BI-RADS labels), BraTS / RadImageNet (MRI/CT).
