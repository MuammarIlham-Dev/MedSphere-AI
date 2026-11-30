#!/usr/bin/env python3
"""
AegisRAG v0.4 — Open-Access Medical Dataset & PubMedBERT Pipeline
Ingests:
  1. NeuML/pubmedbert-base-embeddings (768-dim BERT safetensors + vocab)
  2. NIH MedlinePlus Health Topics (English consumer summaries & synonyms)
  3. WHO Clinical Triage, Red-Flag & Specialty Reference Protocols
  4. Full NCBI StatPearls (NBK430685) streamed directly from tar.gz (no image bloat)

Builds server/rust_agent/data/medical_index.bin (0xAE615003 HNSW v3 format).
"""
import argparse
import html
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
MODEL_DIR = os.path.join(ROOT_DIR, "models", "pubmedbert-base-embeddings")
DATA_DIR = os.path.join(ROOT_DIR, "server", "rust_agent", "data")
DL_CACHE_DIR = os.path.join(DATA_DIR, "downloads")
DEFAULT_INDEX_PATH = os.path.join(DATA_DIR, "medical_index.bin")
SERVER_EXE_WIN = os.path.join(ROOT_DIR, "server", "rust_agent", "target", "release", "aegis-rag-server.exe")
SERVER_EXE_POSIX = os.path.join(ROOT_DIR, "server", "rust_agent", "target", "release", "aegis-rag-server")

STATPEARLS_URL = "https://ftp.ncbi.nlm.nih.gov/pub/litarch/3d/12/statpearls_NBK430685.tar.gz"
MEDLINEPLUS_INDEX_URL = "https://medlineplus.gov/xml.html"
HF_BASE_URL = "https://huggingface.co/NeuML/pubmedbert-base-embeddings/resolve/main"

SKIP_SP_SECTIONS = {
    "references",
    "review questions",
    "disclosure",
    "disclosures",
    "acknowledgments",
    "acknowledgements",
}


def find_server_exe() -> str:
    if os.path.exists(SERVER_EXE_WIN):
        return SERVER_EXE_WIN
    if os.path.exists(SERVER_EXE_POSIX):
        return SERVER_EXE_POSIX
    raise FileNotFoundError(
        "Release binary not found. Run `cd server/rust_agent && cargo build --release` first."
    )


def download_resumable(url: str, dest_path: str, label: str):
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    part_path = dest_path + ".part"
    if os.path.exists(dest_path) and os.path.getsize(dest_path) > 0:
        print(f"[DOWNLOAD] Using cached {label}: {dest_path} ({os.path.getsize(dest_path) / (1024*1024):.1f} MB)", flush=True)
        return

    existing = os.path.getsize(part_path) if os.path.exists(part_path) else 0
    headers = {"User-Agent": "AegisRAG-MedicalIngest/0.4"}
    if existing > 0:
        headers["Range"] = f"bytes={existing}-"
        print(f"[DOWNLOAD] Resuming {label} from {existing / (1024*1024):.1f} MB...", flush=True)
    else:
        print(f"[DOWNLOAD] Fetching {label} from {url}...", flush=True)

    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            status = getattr(resp, "status", 200)
            mode = "ab" if status == 206 and existing > 0 else "wb"
            if mode == "wb":
                existing = 0
            total = int(resp.headers.get("Content-Length") or 0) + existing
            done = existing
            next_log = ((done // (100 * 1024 * 1024)) + 1) * (100 * 1024 * 1024)
            t0 = time.perf_counter()
            with open(part_path, mode) as out:
                while True:
                    buf = resp.read(1024 * 1024)
                    if not buf:
                        break
                    out.write(buf)
                    done += len(buf)
                    if done >= next_log:
                        dt = max(0.001, time.perf_counter() - t0)
                        speed = (done - existing) / (1024 * 1024 * dt)
                        tot_s = f"{total / (1024*1024):.1f} MB" if total > 0 else "?"
                        print(f"  {label}: {done / (1024*1024):.1f} / {tot_s} ({speed:.1f} MB/s)", flush=True)
                        next_log += 100 * 1024 * 1024
        os.replace(part_path, dest_path)
        print(f"[DOWNLOAD DONE] {label}: {os.path.getsize(dest_path) / (1024*1024):.1f} MB", flush=True)
    except urllib.error.HTTPError as e:
        if e.code == 416 and os.path.exists(part_path):
            os.replace(part_path, dest_path)
            return
        raise


def ensure_pubmedbert_model():
    os.makedirs(MODEL_DIR, exist_ok=True)
    for fname in ["config.json", "vocab.txt", "model.safetensors"]:
        dst = os.path.join(MODEL_DIR, fname)
        download_resumable(f"{HF_BASE_URL}/{fname}", dst, f"PubMedBERT/{fname}")


def strip_html(raw: str) -> str:
    txt = re.sub(r"<(li|p|br|h[1-6]|tr)[^>]*>", "\n", raw, flags=re.I)
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = html.unescape(txt)
    lines = [" ".join(line.split()) for line in txt.splitlines()]
    return "\n".join(line for line in lines if line)


def discover_medlineplus_zip_url() -> str:
    req = urllib.request.Request(MEDLINEPLUS_INDEX_URL, headers={"User-Agent": "AegisRAG-MedicalIngest/0.4"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        page = resp.read().decode("utf-8", errors="replace")
    matches = sorted(set(re.findall(r"https?://medlineplus\.gov/xml/mplus_topics_compressed_[0-9-]+\.zip", page)))
    if not matches:
        rel = sorted(set(re.findall(r"xml/mplus_topics_compressed_[0-9-]+\.zip", page)))
        if rel:
            return "https://medlineplus.gov/" + rel[-1]
        raise RuntimeError("Could not locate mplus_topics_compressed zip URL on medlineplus.gov/xml.html")
    return matches[-1]


def iter_medlineplus_docs():
    url = discover_medlineplus_zip_url()
    zip_path = os.path.join(DL_CACHE_DIR, os.path.basename(url))
    download_resumable(url, zip_path, f"NIH MedlinePlus ({os.path.basename(url)})")

    with zipfile.ZipFile(zip_path, "r") as zf:
        xml_names = [n for n in zf.namelist() if n.lower().endswith(".xml")]
        if not xml_names:
            raise RuntimeError(f"No XML file inside {zip_path}")
        with zf.open(xml_names[0], "r") as xml_stream:
            count = 0
            for event, elem in ET.iterparse(xml_stream, events=("end",)):
                if elem.tag != "health-topic":
                    continue
                if elem.attrib.get("language", "English") != "English":
                    elem.clear()
                    continue
                title = (elem.attrib.get("title") or "").strip()
                topic_url = (elem.attrib.get("url") or "").strip()
                synonyms = [
                    (ac.text or "").strip()
                    for ac in elem.findall("also-called")
                    if (ac.text or "").strip()
                ]
                groups = [
                    (gr.text or "").strip()
                    for gr in elem.findall("group")
                    if (gr.text or "").strip()
                ]
                summary_el = elem.find("full-summary")
                summary = strip_html(summary_el.text or "") if summary_el is not None else ""
                elem.clear()
                if not title or len(summary) < 40:
                    continue
                parts = [f"# {title} (NIH MedlinePlus)"]
                if synonyms:
                    parts.append("Also known as: " + ", ".join(synonyms[:15]))
                if groups:
                    parts.append("Clinical Categories: " + ", ".join(groups[:10]))
                if topic_url:
                    parts.append(f"Source URL: {topic_url}")
                parts.append(f"## Clinical Overview & Patient Guidance\n{summary}")
                count += 1
                yield f"MedlinePlus:{title}", "\n\n".join(parts)
            print(f"[MEDLINEPLUS] Extracted {count} English health topics", flush=True)


def iter_who_protocol_docs():
    protocols = [
        (
            "WHO:Acute_Cardiac_Triage",
            "Cardiology / Emergency Medicine",
            """# Acute Chest Pain & Coronary Syndrome Triage Protocol (WHO Primary Care Reference)
## Red-Flag Warning Signs Requiring Emergency Care
Patients presenting with acute chest pain, substernal chest tightness, squeezing chest pressure radiating to the left arm, jaw, shoulder, neck, or back—especially when accompanied by diaphoresis (sweating), dyspnea (shortness of breath), dizziness, nausea, or syncope—require immediate emergency department evaluation and 12-lead ECG. Do not delay for outpatient scheduling when acute coronary syndrome (ACS) is suspected.
## Differential Considerations & Specialist Routing
Non-emergent chest discomfort may relate to musculoskeletal strain, gastroesophageal reflux disease (GERD), anxiety, or pleuritis, but high-risk features (age > 50, hypertension, diabetes, smoking, elevated troponin) require prompt Cardiology evaluation.""",
        ),
        (
            "WHO:Stroke_FAST_Emergency",
            "Neurology / Emergency Medicine",
            """# Acute Stroke Recognition & FAST Emergency Protocol (WHO Clinical Triage)
## Immediate Action Criteria (FAST)
Sudden facial drooping, sudden one-sided arm or leg weakness or numbness, slurred speech or difficulty understanding speech, sudden loss of vision in one or both eyes, or sudden severe thunderclap headache requires urgent ambulance transport for acute neuroimaging (non-contrast CT head) because thrombolytic or thrombectomy interventions are strictly time-dependent.
## Specialist Follow-Up
Confirmed transient ischemic attack (TIA) or non-emergent headaches, chronic migraine, peripheral neuropathy, and seizure monitoring should be routed to Neurology.""",
        ),
        (
            "WHO:Respiratory_Distress_Pneumonia",
            "Pulmonology / Emergency Medicine",
            """# Acute Dyspnea, Asthma, COPD & Pneumonia Triage Guidance (WHO Reference)
## Emergency Airway Signs
Inability to speak in full sentences, cyanosis (blue lips or fingertips), throat or tongue swelling (anaphylaxis), stridor, or oxygen saturation SpO2 < 90% in adults requires emergency oxygen, bronchodilator/epinephrine stabilization as clinically indicated, and immediate hospital care.
## Routine & Urgent Respiratory Care
Persistent cough, wheezing, chronic sputum, asthma exacerbations without hypoxia, COPD management, and follow-up chest X-ray infiltrates warrant Pulmonology or Internal Medicine evaluation.""",
        ),
        (
            "WHO:Breast_Mass_Evaluation",
            "Oncology / Breast Surgery",
            """# Breast Lump, Mammography (BI-RADS) & Diagnostic Workup Protocol
## Important Clinical Boundary
No automated text or photograph-based assistant can diagnose breast cancer or rule out malignancy. A new breast lump, skin dimpling (peau d'orange), nipple retraction, bloody nipple discharge, or suspicious axillary swelling requires clinical breast examination and formal diagnostic imaging (diagnostic mammogram and targeted ultrasound) ordered by a physician.
## Interpreting Written BI-RADS Radiology Reports
BI-RADS 1–2 reports indicate negative or benign findings for routine follow-up. BI-RADS 3 suggests short-interval imaging follow-up. BI-RADS 4 or BI-RADS 5 findings indicate suspicious or highly suggestive abnormalities requiring prompt Oncology / Breast Surgery consultation for image-guided tissue biopsy.""",
        ),
        (
            "WHO:Diabetes_Glycemic_HbA1c_Care",
            "Endocrinology",
            """# Diabetes Mellitus, HbA1c Interpretation & Endocrine Triage (WHO / PEN Protocol)
## Laboratory Reference Context
HbA1c >= 6.5% or fasting plasma glucose >= 126 mg/dL (7.0 mmol/L) on confirmatory testing indicates diabetes mellitus; HbA1c values above 8.0%–9.0% reflect suboptimal glycemic control needing physician medication review, retinal screening, and renal (eGFR / urine albumin) monitoring.
## Hyperglycemic Emergency Red Flags
Fruity breath, persistent vomiting, rapid deep breathing, abdominal pain, or altered mental status with marked hyperglycemia suggests diabetic ketoacidosis (DKA) or hyperosmolar crisis requiring emergency IV fluids and hospital care. Routine medication adjustment and thyroid (TSH) abnormalities route to Endocrinology.""",
        ),
        (
            "WHO:Urinary_Infection_Pyelonephritis",
            "Nephrology & Urology",
            """# Urinary Tract Infection, Pyelonephritis & Renal Triage Guidance
## Lower UTI vs Upper Tract (Pyelonephritis)
Dysuria (burning pain during urination), urinary frequency, and suprapubic discomfort without systemic fever typically reflect uncomplicated lower cystitis. Flank or lower back pain, fever, chills, nausea, or costovertebral angle tenderness suggests acute pyelonephritis requiring urgent clinician evaluation, urinalysis/culture, and physician-prescribed antibiotic therapy. Hematuria or recurrent renal colic routes to Nephrology & Urology.""",
        ),
        (
            "WHO:Abdominal_Pain_GI_Triage",
            "Gastroenterology",
            """# Acute & Chronic Abdominal Pain Triage (WHO Primary Care)
## Surgical / Hemorrhagic Red Flags
Vomiting blood (hematemesis), black tarry stools (melena), rigid/board-like abdomen, jaundice with high fever, or severe lower abdominal pain during pregnancy requires emergency department surgical and obstetric evaluation.
## Routine GI Evaluation
Chronic heartburn (GERD), dyspepsia, mild non-bloody diarrhea, constipation, bloating, and elevated liver enzymes (ALT/AST) route to Gastroenterology.""",
        ),
        (
            "WHO:Mental_Health_Crisis_Care",
            "Psychiatry",
            """# Mental Health Crisis & Behavioral Health Triage Protocol (WHO mhGAP)
## Immediate Crisis Escalation
Any active thoughts of suicide, self-harm, or inability to maintain personal safety requires immediate crisis hotline intervention (e.g., 988 Suicide & Crisis Lifeline in the US or local emergency services) and urgent psychiatric stabilization.
## Non-Crisis Care
Persistent depressed mood, anxiety disorders, panic attacks, insomnia, or trauma-related distress should be connected to licensed Psychiatry or behavioral health clinicians.""",
        ),
    ]
    for src, section, text in protocols:
        yield src, f"{text}\n## Recommended Specialty\n{section}"
    print(f"[WHO] Generated {len(protocols)} clinical triage protocols", flush=True)


def extract_elem_text(elem) -> str:
    return " ".join("".join(elem.itertext()).split())


PRIORITY_SP_SECTIONS = [
    "introduction",
    "history and physical",
    "evaluation",
    "differential diagnosis",
    "treatment / management",
    "treatment",
    "management",
    "etiology",
    "complications",
]


def parse_statpearls_nxml(xml_bytes: bytes, mode: str = "article"):
    root = ET.fromstring(xml_bytes)
    title_el = root.find(".//book-part-meta/title-group/title")
    if title_el is None:
        title_el = root.find(".//title-group/title")
    title = extract_elem_text(title_el) if title_el is not None else ""
    if not title:
        return None

    sections = []
    body = root.find(".//body")
    if body is None:
        return None
    for sec in body.findall("./sec"):
        sec_title_el = sec.find("./title")
        sec_title = extract_elem_text(sec_title_el) if sec_title_el is not None else "Overview"
        if sec_title.lower().strip() in SKIP_SP_SECTIONS:
            continue
        paras = []
        for p in sec.iter("p"):
            txt = extract_elem_text(p)
            if len(txt) >= 20:
                paras.append(txt)
        if paras:
            sections.append((sec_title, "\n\n".join(paras)))

    if not sections:
        return None

    if mode == "article":
        def rank_key(item):
            sl = item[0].lower().strip()
            for idx, p in enumerate(PRIORITY_SP_SECTIONS):
                if sl == p or p in sl:
                    return idx
            return len(PRIORITY_SP_SECTIONS) + 1

        ordered = sorted(sections, key=rank_key)
        header = f"# {title} (NCBI StatPearls)\n"
        budget = 3400 - len(header)
        chosen = []
        for sec_title, sec_body in ordered:
            snippet = sec_body.splitlines()[0][:650].strip()
            entry = f"## {sec_title}\n{snippet}"
            if len(entry) <= budget:
                chosen.append(entry)
                budget -= len(entry) + 2
            elif budget >= 240 and not chosen:
                chosen.append(entry[:budget])
                break
        if not chosen:
            chosen.append(f"## {ordered[0][0]}\n{ordered[0][1][:3000]}")
        digest = header + "\n\n".join(chosen)
        return f"StatPearls:{title}", digest, True

    doc_lines = [f"# {title} (NCBI StatPearls)"]
    for sec_title, sec_body in sections:
        doc_lines.append(f"## {sec_title}\n{sec_body}")
    return f"StatPearls:{title}", "\n\n".join(doc_lines), False


def iter_statpearls_docs(max_articles: int = 0, mode: str = "article"):
    tar_path = os.path.join(DL_CACHE_DIR, "statpearls_NBK430685.tar.gz")
    download_resumable(STATPEARLS_URL, tar_path, "NCBI StatPearls (NBK430685)")

    print(f"[STATPEARLS] Streaming .nxml articles directly from tar.gz (mode={mode})...", flush=True)
    count = 0
    errors = 0
    with tarfile.open(tar_path, "r|gz") as tf:
        for member in tf:
            if not member.isfile() or not member.name.lower().endswith(".nxml"):
                continue
            fobj = tf.extractfile(member)
            if fobj is None:
                continue
            try:
                parsed = parse_statpearls_nxml(fobj.read(), mode=mode)
                if parsed is not None:
                    count += 1
                    yield parsed
                    if count % 1000 == 0:
                        print(f"  [STATPEARLS] parsed {count} articles...", flush=True)
                    if max_articles > 0 and count >= max_articles:
                        break
            except Exception:
                errors += 1
    print(f"[STATPEARLS] Streamed {count} articles ({errors} skipped)", flush=True)


def chunk_markdown_doc(source_id: str, text: str, max_bytes: int, overlap_bytes: int):
    """
    Deterministic Markdown heading-aware chunker preserving section breadcrumbs
    for batch PubMedBERT vectorization prior to C++20 --batch-ingest.
    """
    lines = text.splitlines(keepends=True)
    sections = []
    cur_heading = "Overview"
    cur_buf = []
    cur_start = 0
    offset = 0

    for line in lines:
        stripped = line.strip()
        if stripped.startswith("#"):
            if cur_buf:
                body = "".join(cur_buf).strip()
                if len(body) >= 40:
                    sections.append((cur_heading, cur_start, offset, body))
                cur_buf = []
            cur_heading = stripped.lstrip("#").strip()[:120] or "Overview"
            cur_start = offset
        cur_buf.append(line)
        offset += len(line.encode("utf-8"))

    if cur_buf:
        body = "".join(cur_buf).strip()
        if len(body) >= 40:
            sections.append((cur_heading, cur_start, offset, body))

    out = []
    for heading, s_start, _s_end, sec_text in sections:
        b = sec_text.encode("utf-8")
        if len(b) <= max_bytes:
            out.append({
                "source_id": source_id,
                "section_path": heading,
                "start_byte": s_start,
                "end_byte": s_start + len(b),
                "text": sec_text,
            })
            continue

        pos = 0
        while pos < len(b):
            end = min(pos + max_bytes, len(b))
            if end < len(b):
                # Align to UTF-8 char boundary then nearest whitespace/sentence break
                while end > pos and (b[end] & 0xC0) == 0x80:
                    end -= 1
                window = b[pos:end].decode("utf-8", errors="ignore")
                brk = max(window.rfind(". "), window.rfind("\n"))
                if brk > len(window) // 2:
                    end = pos + len(window[: brk + 1].encode("utf-8"))
            while pos < len(b) and (b[pos] & 0xC0) == 0x80:
                pos += 1
            chunk_str = b[pos:end].decode("utf-8", errors="ignore").strip()
            if len(chunk_str) >= 40:
                out.append({
                    "source_id": source_id,
                    "section_path": heading,
                    "start_byte": s_start + pos,
                    "end_byte": s_start + end,
                    "text": chunk_str,
                })
            if end >= len(b):
                break
            nxt = max(end - overlap_bytes, pos + 1)
            while nxt < len(b) and (b[nxt] & 0xC0) == 0x80:
                nxt += 1
            pos = nxt
    return out


class TorchPubMedBertEmbedder:
    def __init__(self, model_dir: str, max_seq_len: int = 256):
        import torch
        from transformers import AutoModel, AutoTokenizer

        torch.set_num_threads(min(8, os.cpu_count() or 4))
        self.torch = torch
        self.tok = AutoTokenizer.from_pretrained(model_dir)
        self.model = AutoModel.from_pretrained(model_dir).eval()
        self.max_seq_len = max_seq_len

    def embed_batch(self, texts):
        import torch.nn.functional as F

        enc = self.tok(
            texts,
            padding=True,
            truncation=True,
            max_length=self.max_seq_len,
            return_tensors="pt",
        )
        with self.torch.no_grad():
            out = self.model(**enc)
            mask = enc["attention_mask"].unsqueeze(-1).float()
            pooled = (out.last_hidden_state * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-9)
            normed = F.normalize(pooled, p=2, dim=1)
        return normed.tolist()


def main():
    parser = argparse.ArgumentParser(description="AegisRAG Medical Dataset & PubMedBERT Indexer")
    parser.add_argument("--all", action="store_true", help="Download model + MedlinePlus + WHO + full StatPearls and build index")
    parser.add_argument("--download-model-only", action="store_true")
    parser.add_argument("--medlineplus", action="store_true")
    parser.add_argument("--who", action="store_true")
    parser.add_argument("--statpearls", action="store_true")
    parser.add_argument(
        "--statpearls-mode",
        choices=["article", "deep"],
        default="article",
        help="article = 1 clinical digest chunk per article (~9k chunks total, fast CPU); deep = every subsection",
    )
    parser.add_argument("--max-statpearls", type=int, default=0, help="Optional cap on StatPearls articles (0 = all)")
    parser.add_argument("--dataset", default="medical_kb")
    parser.add_argument("--index", default=DEFAULT_INDEX_PATH)
    parser.add_argument("--max-bytes", type=int, default=2400)
    parser.add_argument("--overlap-bytes", type=int, default=200)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--max-seq-len", type=int, default=128)
    parser.add_argument("--rust-embed", action="store_true", help="Embed inside aegis-rag-server instead of Python PyTorch")
    parser.add_argument("--keep-jsonl", action="store_true")
    parser.add_argument("--clean-downloads", action="store_true", help="Remove cached downloads after successful ingest")
    args = parser.parse_args()

    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(DL_CACHE_DIR, exist_ok=True)
    ensure_pubmedbert_model()
    if args.download_model_only:
        print("[DONE] PubMedBERT model ready at:", MODEL_DIR, flush=True)
        return

    run_mplus = args.all or args.medlineplus
    run_who = args.all or args.who
    run_sp = args.all or args.statpearls
    if not (run_mplus or run_who or run_sp):
        run_mplus = True
        run_who = True

    server_exe = find_server_exe()
    jsonl_path = os.path.join(DATA_DIR, f"{args.dataset}_ingest.jsonl")

    def doc_stream():
        if run_who:
            for src_id, text in iter_who_protocol_docs():
                yield src_id, text, False
        if run_mplus:
            for src_id, text in iter_medlineplus_docs():
                yield src_id, text, False
        if run_sp:
            yield from iter_statpearls_docs(
                max_articles=args.max_statpearls,
                mode=args.statpearls_mode,
            )

    t0 = time.perf_counter()
    if args.rust_embed:
        doc_count = 0
        with open(jsonl_path, "w", encoding="utf-8") as jf:
            for src_id, text, is_digest in doc_stream():
                if is_digest:
                    jf.write(json.dumps({
                        "source_id": src_id,
                        "section_path": "Clinical Digest",
                        "text": text,
                        "start_byte": 0,
                        "end_byte": len(text.encode("utf-8")),
                    }) + "\n")
                else:
                    jf.write(json.dumps({"source_id": src_id, "content": text, "mode": "markdown"}) + "\n")
                doc_count += 1
        print(f"[JSONL] Wrote {doc_count} documents for Rust embedding", flush=True)
    else:
        seen_sources = set()
        if os.path.exists(jsonl_path):
            with open(jsonl_path, "r", encoding="utf-8", errors="ignore") as existing_f:
                for line in existing_f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        rec = json.loads(line)
                        if "source_id" in rec and "vector" in rec:
                            seen_sources.add(rec["source_id"])
                    except Exception:
                        pass
            if seen_sources:
                print(f"[RESUME] Skipping {len(seen_sources)} already-embedded source_ids from {jsonl_path}", flush=True)

        embedder = TorchPubMedBertEmbedder(MODEL_DIR, max_seq_len=args.max_seq_len)
        batch = []
        total_chunks = 0
        t_emb0 = time.perf_counter()

        def flush_batch(jf):
            nonlocal total_chunks
            if not batch:
                return
            vecs = embedder.embed_batch([c["text"] for c in batch])
            for c, v in zip(batch, vecs):
                c["vector"] = [round(float(x), 6) for x in v]
                jf.write(json.dumps(c) + "\n")
            jf.flush()
            total_chunks += len(batch)
            batch.clear()
            if total_chunks % 500 < args.batch_size:
                dt = max(0.001, time.perf_counter() - t_emb0)
                print(
                    f"[EMBED] new_chunks={total_chunks} elapsed={dt:.1f}s ({total_chunks / dt:.1f} chunks/s)",
                    flush=True,
                )

        open_mode = "a" if seen_sources else "w"
        with open(jsonl_path, open_mode, encoding="utf-8") as jf:
            for src_id, text, is_digest in doc_stream():
                if src_id in seen_sources:
                    continue
                if is_digest:
                    chunks = [{
                        "source_id": src_id,
                        "section_path": "Clinical Digest",
                        "start_byte": 0,
                        "end_byte": len(text.encode("utf-8")),
                        "text": text,
                    }]
                else:
                    chunks = chunk_markdown_doc(src_id, text, args.max_bytes, args.overlap_bytes)
                for ch in chunks:
                    batch.append(ch)
                    if len(batch) >= args.batch_size:
                        flush_batch(jf)
            flush_batch(jf)
        print(f"[EMBED DONE] new_chunks={total_chunks} in {time.perf_counter() - t_emb0:.1f}s", flush=True)

    cmd = [
        server_exe,
        "--batch-ingest",
        jsonl_path,
        "--dataset",
        args.dataset,
        "--index",
        args.index,
        "--max-bytes",
        str(args.max_bytes),
        "--overlap-bytes",
        str(args.overlap_bytes),
        "--checkpoint-every",
        "2500",
    ]
    env = os.environ.copy()
    env["AEGIS_EMBED_MODEL_DIR"] = MODEL_DIR
    print(f"[INDEX] Running: {' '.join(cmd)}", flush=True)
    subprocess.run(cmd, env=env, check=True)

    if not args.keep_jsonl and os.path.exists(jsonl_path):
        os.remove(jsonl_path)
    if args.clean_downloads:
        for fname in os.listdir(DL_CACHE_DIR):
            fpath = os.path.join(DL_CACHE_DIR, fname)
            if os.path.isfile(fpath):
                os.remove(fpath)

    idx_mb = os.path.getsize(args.index) / (1024 * 1024)
    print(f"[COMPLETE] Medical index saved at {args.index} ({idx_mb:.2f} MB) in {time.perf_counter() - t0:.1f}s", flush=True)


if __name__ == "__main__":
    main()
