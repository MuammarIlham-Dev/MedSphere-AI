mod connectors;
mod doctors;
mod embedder;
mod exporter;
mod ffi;
mod formatter;
mod intake;
mod llm;
mod ocr;
mod triage;
mod verifier;

use std::convert::Infallible;
use std::env;
use std::io::{BufRead, BufReader};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Instant;

use axum::{
    extract::{DefaultBodyLimit, FromRequest, Multipart, Path, Query, Request, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    routing::{get, post},
    Json, Router,
};
use base64::Engine as _;
use futures_util::stream;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::services::ServeDir;
use tracing::{info, warn};

use crate::connectors::{
    clean_pdf_page_text, extract_pdf_from_base64, extract_pdf_from_bytes, extract_pdf_from_path,
    extract_sqlite_tables,
};
use crate::doctors::{BookAppointmentRequest, DoctorDirectory, DoctorError, DoctorSearchParams};
use crate::embedder::LocalEmbedder;
use crate::exporter::{export_verified_answer, ExportFormat};
use crate::ffi::{chunk_text, AegisChunkMode, Chunk, NativeRetriever};
use crate::formatter::{format_verified_answer, ResponseFormat};
use crate::intake::{
    MedicalSessionManager, MedicalTurnRequest, StartSessionRequest,
};
use crate::llm::{
    deterministic_hash_embedding, LlmProvider, ProviderConfig, ProviderKind, UniversalProvider,
};
use crate::ocr::{extract_report, OcrError};
use crate::verifier::{
    build_strict_system_prompt, build_user_prompt, verify_llm_output, StrictnessMode,
    VerificationReport, VerifiedAnswer, DEFAULT_ABSTENTION_MESSAGE,
};

struct AppState {
    retriever: NativeRetriever,
    embedder: LocalEmbedder,
    doctors: DoctorDirectory,
    sessions: MedicalSessionManager,
    default_provider: Option<ProviderConfig>,
    agent_api_key: Option<String>,
    allow_unauth_dev: bool,
    require_user_id: bool,
    index_path: String,
    default_persona: Option<String>,
}

#[derive(Deserialize)]
struct IngestRequest {
    source_id: String,
    content: String,
    #[serde(default)]
    max_bytes: Option<usize>,
    #[serde(default)]
    overlap_bytes: Option<usize>,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    provider: Option<ProviderConfig>,
}

#[derive(Deserialize)]
struct PdfIngestRequest {
    source_id: String,
    #[serde(default)]
    pdf_base64: Option<String>,
    #[serde(default)]
    file_path: Option<String>,
    #[serde(default)]
    max_bytes: Option<usize>,
    #[serde(default)]
    overlap_bytes: Option<usize>,
    #[serde(default)]
    provider: Option<ProviderConfig>,
}

#[derive(Deserialize)]
struct SqliteIngestRequest {
    db_path: String,
    #[serde(default)]
    tables: Option<Vec<String>>,
    #[serde(default)]
    max_rows_per_table: Option<usize>,
    #[serde(default)]
    max_bytes: Option<usize>,
    #[serde(default)]
    provider: Option<ProviderConfig>,
}

#[derive(Serialize)]
struct IngestResponse {
    dataset_id: String,
    source_id: String,
    chunks_indexed: usize,
    dataset_total_chunks: usize,
}

#[derive(Serialize)]
struct PdfIngestResponse {
    dataset_id: String,
    source_id: String,
    pages_extracted: usize,
    chunks_indexed: usize,
    dataset_total_chunks: usize,
}

#[derive(Serialize)]
struct SqliteTableSummary {
    table: String,
    rows_read: usize,
    chunks_indexed: usize,
}

#[derive(Serialize)]
struct SqliteIngestResponse {
    dataset_id: String,
    db_path: String,
    tables_indexed: Vec<SqliteTableSummary>,
    total_chunks_indexed: usize,
    dataset_total_chunks: usize,
}

#[derive(Deserialize)]
struct QueryRequest {
    dataset_id: String,
    query: String,
    #[serde(default = "default_top_k")]
    top_k: usize,
    #[serde(default = "default_min_dense")]
    min_dense_score: f32,
    #[serde(default = "default_min_sparse")]
    min_sparse_score: f32,
    #[serde(default)]
    strictness: StrictnessMode,
    #[serde(default)]
    response_format: ResponseFormat,
    #[serde(default)]
    report_title: Option<String>,
    #[serde(default)]
    agent_persona: Option<String>,
    #[serde(default)]
    provider: Option<ProviderConfig>,
}

#[derive(Deserialize)]
struct ExportRequest {
    verified_answer: VerifiedAnswer,
    format: ExportFormat,
    #[serde(default)]
    title: Option<String>,
}

fn default_top_k() -> usize {
    5
}
fn default_min_dense() -> f32 {
    0.42
}
fn default_min_sparse() -> f32 {
    0.8
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn check_auth_key(
    headers: &HeaderMap,
    expected: &Option<String>,
    allow_unauth_dev: bool,
) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    let secret = match expected.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => s,
        None => {
            if allow_unauth_dev {
                return Ok(());
            }
            return Err((
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({ "error": "Server misconfigured: AEGIS_API_KEY is required" })),
            ));
        }
    };
    let supplied = headers
        .get("x-aegis-key")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .or_else(|| {
            headers
                .get("authorization")
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.strip_prefix("Bearer "))
                .map(str::trim)
        });

    if supplied.is_some_and(|val| constant_time_eq(val.as_bytes(), secret.as_bytes())) {
        Ok(())
    } else {
        Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Unauthorized: invalid or missing Aegis API key" })),
        ))
    }
}

fn check_auth(
    headers: &HeaderMap,
    state: &AppState,
) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    check_auth_key(headers, &state.agent_api_key, state.allow_unauth_dev)
}

fn extract_user_id(
    headers: &HeaderMap,
    require_user_id: bool,
) -> Result<Option<String>, (StatusCode, Json<serde_json::Value>)> {
    let raw = headers
        .get("x-user-id")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    match raw {
        Some(uid) if uid.len() <= 128 => Ok(Some(uid.to_string())),
        Some(_) => Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid x-user-id header" })),
        )),
        None if require_user_id => Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Unauthorized: missing x-user-id header" })),
        )),
        None => Ok(None),
    }
}

fn resolve_provider(
    req_provider: Option<ProviderConfig>,
    default_provider: &Option<ProviderConfig>,
) -> Result<UniversalProvider, (StatusCode, Json<serde_json::Value>)> {
    let cfg = req_provider.or_else(|| default_provider.clone()).ok_or_else(|| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "No LLM provider configured in request or server environment" })),
        )
    })?;
    UniversalProvider::new(cfg).map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("LLM provider config error: {}", e) })),
        )
    })
}

fn parse_chunk_mode(mode: Option<&str>) -> AegisChunkMode {
    match mode.unwrap_or("auto").to_lowercase().as_str() {
        "markdown" | "md" => AegisChunkMode::Markdown,
        "record" | "jsonl" | "csv" => AegisChunkMode::Record,
        "recursive" => AegisChunkMode::Recursive,
        "pdf" | "pdf_pages" => AegisChunkMode::PdfPages,
        _ => AegisChunkMode::Auto,
    }
}

async fn health(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let total = state.retriever.count(None).unwrap_or(0);
    Json(json!({
        "status": "ok",
        "engine": "AegisRAG v0.4 (C17 + C++20 Hybrid v3 + Rust Axum + PubMedBERT Candle + Medical Phase 1)",
        "embedding_dim": state.retriever.dim(),
        "embedding_backend": state.embedder.backend_name(),
        "doctors_backend": state.doctors.mode_name(),
        "total_indexed_chunks": total
    }))
}

async fn compute_dense_vector(
    text: &str,
    dim: usize,
    embedder: &LocalEmbedder,
    req_provider: &Option<ProviderConfig>,
) -> Result<Vec<f32>, (StatusCode, Json<serde_json::Value>)> {
    if let Some(cfg) = req_provider {
        if cfg.embed_model.as_deref() == Some("cloud") {
            let provider = UniversalProvider::new(cfg.clone()).map_err(|e| {
                (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": format!("LLM provider config error: {}", e) })),
                )
            })?;
            return provider.embed(text, dim).await.map_err(|e| {
                (
                    StatusCode::BAD_GATEWAY,
                    Json(json!({ "error": format!("Embedding failed: {}", e) })),
                )
            });
        }
    }
    Ok(embedder.embed(text))
}

async fn compute_dense_vectors_batch(
    texts: &[&str],
    dim: usize,
    embedder: &LocalEmbedder,
    req_provider: &Option<ProviderConfig>,
) -> Result<Vec<Vec<f32>>, (StatusCode, Json<serde_json::Value>)> {
    if let Some(cfg) = req_provider {
        if cfg.embed_model.as_deref() == Some("cloud") {
            let provider = UniversalProvider::new(cfg.clone()).map_err(|e| {
                (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": format!("LLM provider config error: {}", e) })),
                )
            })?;
            let mut out = Vec::with_capacity(texts.len());
            for &t in texts {
                out.push(provider.embed(t, dim).await.map_err(|e| {
                    (
                        StatusCode::BAD_GATEWAY,
                        Json(json!({ "error": format!("Embedding failed: {}", e) })),
                    )
                })?);
            }
            return Ok(out);
        }
    }
    Ok(embedder.embed_batch(texts))
}

async fn ingest_dataset(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(dataset_id): Path<String>,
    Json(req): Json<IngestRequest>,
) -> Result<Json<IngestResponse>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;

    let chunks = chunk_text(
        &req.source_id,
        &req.content,
        req.max_bytes,
        req.overlap_bytes,
        parse_chunk_mode(req.mode.as_deref()),
    )
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("C17 chunking failed: {}", e) })),
        )
    })?;

    let dim = state.retriever.dim();
    let chunk_refs: Vec<&str> = chunks.iter().map(|c| c.text.as_str()).collect();
    let vectors = compute_dense_vectors_batch(&chunk_refs, dim, &state.embedder, &req.provider).await?;
    for (ch, vec) in chunks.iter().zip(vectors.iter()) {
        state
            .retriever
            .upsert(&dataset_id, ch, &req.source_id, vec)
            .map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": format!("C++20 index upsert failed: {}", e) })),
                )
            })?;
    }

    let _ = state.retriever.save(&state.index_path);
    let ds_total = state.retriever.count(Some(&dataset_id)).unwrap_or(0);

    Ok(Json(IngestResponse {
        dataset_id,
        source_id: req.source_id,
        chunks_indexed: chunks.len(),
        dataset_total_chunks: ds_total,
    }))
}

async fn index_extracted_pdf(
    state: &AppState,
    dataset_id: &str,
    source_id: &str,
    extracted: crate::connectors::ExtractedPdf,
    max_bytes: Option<usize>,
    overlap_bytes: Option<usize>,
    provider: &Option<ProviderConfig>,
) -> Result<PdfIngestResponse, (StatusCode, Json<serde_json::Value>)> {
    let chunks = chunk_text(
        source_id,
        &extracted.form_feed_text,
        max_bytes,
        overlap_bytes,
        AegisChunkMode::PdfPages,
    )
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("C17 PDF chunking failed: {}", e) })),
        )
    })?;

    let dim = state.retriever.dim();
    let chunk_refs: Vec<&str> = chunks.iter().map(|c| c.text.as_str()).collect();
    let vectors = compute_dense_vectors_batch(&chunk_refs, dim, &state.embedder, provider).await?;
    for (ch, vec) in chunks.iter().zip(vectors.iter()) {
        state
            .retriever
            .upsert(dataset_id, ch, source_id, vec)
            .map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": format!("C++20 index upsert failed: {}", e) })),
                )
            })?;
    }

    let _ = state.retriever.save(&state.index_path);
    let ds_total = state.retriever.count(Some(dataset_id)).unwrap_or(0);

    Ok(PdfIngestResponse {
        dataset_id: dataset_id.to_string(),
        source_id: source_id.to_string(),
        pages_extracted: extracted.page_count,
        chunks_indexed: chunks.len(),
        dataset_total_chunks: ds_total,
    })
}

async fn ingest_pdf(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(dataset_id): Path<String>,
    Json(req): Json<PdfIngestRequest>,
) -> Result<Json<PdfIngestResponse>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;

    let extracted = match (req.pdf_base64.as_deref(), req.file_path.as_deref()) {
        (Some(b64), _) => extract_pdf_from_base64(b64),
        (None, Some(path)) => extract_pdf_from_path(path),
        (None, None) => {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "Provide either pdf_base64 or file_path" })),
            ));
        }
    }
    .map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("PDF extraction failed: {}", e) })),
        )
    })?;

    let resp = index_extracted_pdf(
        &state,
        &dataset_id,
        &req.source_id,
        extracted,
        req.max_bytes,
        req.overlap_bytes,
        &req.provider,
    )
    .await?;
    Ok(Json(resp))
}

async fn ingest_pdf_upload(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(dataset_id): Path<String>,
    mut multipart: Multipart,
) -> Result<Json<PdfIngestResponse>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;

    let mut file_bytes: Option<Vec<u8>> = None;
    let mut source_id: Option<String> = None;
    let mut max_bytes: Option<usize> = None;
    let mut overlap_bytes: Option<usize> = None;

    while let Some(field) = multipart.next_field().await.map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("multipart upload error: {}", e) })),
        )
    })? {
        let name = field.name().unwrap_or_default().to_string();
        match name.as_str() {
            "file" => {
                if source_id.is_none() {
                    if let Some(fname) = field.file_name() {
                        if !fname.trim().is_empty() {
                            source_id = Some(fname.trim().to_string());
                        }
                    }
                }
                let data = field.bytes().await.map_err(|e| {
                    (
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "error": format!("failed reading uploaded bytes: {}", e) })),
                    )
                })?;
                file_bytes = Some(data.to_vec());
            }
            "source_id" => {
                let txt = field.text().await.unwrap_or_default();
                if !txt.trim().is_empty() {
                    source_id = Some(txt.trim().to_string());
                }
            }
            "max_bytes" => {
                if let Ok(v) = field.text().await.unwrap_or_default().trim().parse::<usize>() {
                    max_bytes = Some(v);
                }
            }
            "overlap_bytes" => {
                if let Ok(v) = field.text().await.unwrap_or_default().trim().parse::<usize>() {
                    overlap_bytes = Some(v);
                }
            }
            _ => {}
        }
    }

    let bytes = file_bytes.ok_or_else(|| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Missing multipart 'file' field" })),
        )
    })?;
    let src = source_id.unwrap_or_else(|| "uploaded.pdf".to_string());
    let extracted = extract_pdf_from_bytes(&bytes).map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("PDF extraction failed: {}", e) })),
        )
    })?;

    let resp = index_extracted_pdf(
        &state,
        &dataset_id,
        &src,
        extracted,
        max_bytes,
        overlap_bytes,
        &None,
    )
    .await?;
    Ok(Json(resp))
}

async fn ingest_sqlite(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(dataset_id): Path<String>,
    Json(req): Json<SqliteIngestRequest>,
) -> Result<Json<SqliteIngestResponse>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;

    let extracted_tables = extract_sqlite_tables(
        &req.db_path,
        req.tables.as_deref(),
        req.max_rows_per_table.unwrap_or(50_000),
    )
    .map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("SQLite extraction failed: {}", e) })),
        )
    })?;

    let dim = state.retriever.dim();
    let mut summaries = Vec::with_capacity(extracted_tables.len());
    let mut total_indexed = 0usize;

    for tbl in extracted_tables {
        let source_label = format!("{}::{}", req.db_path, tbl.table_name);
        let mut chunks = chunk_text(
            &source_label,
            &tbl.record_lines,
            req.max_bytes,
            Some(0),
            AegisChunkMode::Record,
        )
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("C17 SQLite chunking failed: {}", e) })),
            )
        })?;

        let tbl_refs: Vec<&str> = chunks.iter().map(|c| c.text.as_str()).collect();
        let vectors =
            compute_dense_vectors_batch(&tbl_refs, dim, &state.embedder, &req.provider).await?;
        for (ch, vec) in chunks.iter_mut().zip(vectors.iter()) {
            ch.section_path = format!("table:{}", tbl.table_name);
            state
                .retriever
                .upsert(&dataset_id, ch, &source_label, vec)
                .map_err(|e| {
                    (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(json!({ "error": format!("C++20 index upsert failed: {}", e) })),
                    )
                })?;
        }

        total_indexed += chunks.len();
        summaries.push(SqliteTableSummary {
            table: tbl.table_name,
            rows_read: tbl.row_count,
            chunks_indexed: chunks.len(),
        });
    }

    let _ = state.retriever.save(&state.index_path);
    let ds_total = state.retriever.count(Some(&dataset_id)).unwrap_or(0);

    Ok(Json(SqliteIngestResponse {
        dataset_id,
        db_path: req.db_path,
        tables_indexed: summaries,
        total_chunks_indexed: total_indexed,
        dataset_total_chunks: ds_total,
    }))
}

async fn run_verified_rag(
    state: &AppState,
    req: QueryRequest,
) -> Result<VerifiedAnswer, (StatusCode, Json<serde_json::Value>)> {
    let dim = state.retriever.dim();
    let q_vec = compute_dense_vector(&req.query, dim, &state.embedder, &req.provider).await?;

    let retrieval = state
        .retriever
        .search(
            &req.dataset_id,
            &req.query,
            Some(&q_vec),
            req.top_k,
            req.min_dense_score,
            req.min_sparse_score,
            60.0,
        )
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("C++20 retrieval failed: {}", e) })),
            )
        })?;

    if retrieval.abstained || retrieval.hits.is_empty() {
        return Ok(VerifiedAnswer {
            status: "ABSTAINED".into(),
            abstention_reason: Some("PRE_GENERATION_GATE_BELOW_RELEVANCE_FLOOR".into()),
            answer: DEFAULT_ABSTENTION_MESSAGE.into(),
            formatted_output: DEFAULT_ABSTENTION_MESSAGE.into(),
            response_format: format!("{:?}", req.response_format).to_lowercase(),
            citations: vec![],
            verification: VerificationReport {
                total_claims: 0,
                verified_claims: 0,
                rejected_claims: 0,
                strictness: req.strictness,
                claim_audits: vec![],
            },
        });
    }

    let provider = resolve_provider(req.provider, &state.default_provider)?;
    let persona = req
        .agent_persona
        .as_deref()
        .or(state.default_persona.as_deref());
    let sys_prompt = build_strict_system_prompt(persona);
    let user_prompt = build_user_prompt(&req.query, &retrieval.hits);

    let raw_llm = provider
        .generate_strict_json(&sys_prompt, &user_prompt)
        .await
        .map_err(|e| {
            (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": format!("LLM generation failed: {}", e) })),
            )
        })?;

    let mut verified = verify_llm_output(&raw_llm, &retrieval.hits, req.strictness);
    let title = req
        .report_title
        .as_deref()
        .unwrap_or(&req.query);
    verified.formatted_output = format_verified_answer(&verified, req.response_format, title);
    verified.response_format = format!("{:?}", req.response_format).to_lowercase();
    Ok(verified)
}

async fn query_agent(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(req): Json<QueryRequest>,
) -> Result<Json<VerifiedAnswer>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;
    let answer = run_verified_rag(&state, req).await?;
    Ok(Json(answer))
}

async fn export_agent_report(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(req): Json<ExportRequest>,
) -> Result<Response, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;
    let title = req.title.as_deref().unwrap_or("AegisRAG Verified Report");
    let artifact = export_verified_answer(&req.verified_answer, req.format, title).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Export failed: {}", e) })),
        )
    })?;

    let disp = format!("attachment; filename=\"{}\"", artifact.filename);
    let resp = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, artifact.content_type)
        .header(header::CONTENT_DISPOSITION, disp)
        .body(axum::body::Body::from(artifact.bytes))
        .unwrap();
    Ok(resp)
}

async fn stream_agent(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(req): Json<QueryRequest>,
) -> Result<
    Sse<impl futures_util::Stream<Item = Result<Event, Infallible>>>,
    (StatusCode, Json<serde_json::Value>),
> {
    check_auth(&headers, &state)?;
    let answer = run_verified_rag(&state, req).await?;

    let events: Vec<Result<Event, Infallible>> = vec![
        Ok(Event::default()
            .event("verification")
            .data(serde_json::to_string(&answer.verification).unwrap_or_default())),
        Ok(Event::default()
            .event("citations")
            .data(serde_json::to_string(&answer.citations).unwrap_or_default())),
        Ok(Event::default()
            .event("answer")
            .data(serde_json::to_string(&answer).unwrap_or_default())),
        Ok(Event::default().event("done").data("[DONE]")),
    ];

    Ok(Sse::new(stream::iter(events)).keep_alive(KeepAlive::default()))
}

fn load_dotenv_if_present() {
    let Ok(contents) = std::fs::read_to_string(".env") else {
        return;
    };
    for raw_line in contents.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        let key = k.trim();
        let mut val = v.trim();
        if (val.starts_with('"') && val.ends_with('"') && val.len() >= 2)
            || (val.starts_with('\'') && val.ends_with('\'') && val.len() >= 2)
        {
            val = &val[1..val.len() - 1];
        }
        if !key.is_empty() && env::var_os(key).is_none() {
            env::set_var(key, val);
        }
    }
}

fn load_default_provider_from_env() -> Option<ProviderConfig> {
    let api_key = env::var("LLM_API_KEY")
        .or_else(|_| env::var("GEMINI_API_KEY"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())?;
    let kind = match env::var("LLM_PROVIDER")
        .unwrap_or_else(|_| "gemini".into())
        .to_lowercase()
        .as_str()
    {
        "openai" => ProviderKind::OpenAi,
        "anthropic" => ProviderKind::Anthropic,
        "openai_compatible" | "custom" => ProviderKind::OpenAiCompatible,
        _ => ProviderKind::Gemini,
    };
    let chat_model = env::var("LLM_CHAT_MODEL")
        .or_else(|_| env::var("GEMINI_MODEL"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| match kind {
            ProviderKind::Gemini => "gemini-3.5-flash-lite".into(),
            ProviderKind::OpenAi | ProviderKind::OpenAiCompatible => "gpt-4o-mini".into(),
            ProviderKind::Anthropic => "claude-3-5-sonnet-20241022".into(),
        });
    let embed_model = env::var("LLM_EMBED_MODEL").ok();
    let base_url = env::var("LLM_BASE_URL").ok();

    Some(ProviderConfig {
        kind,
        api_key,
        chat_model,
        embed_model,
        base_url,
    })
}

fn load_and_sync_local_index(index_path: &str, dim: usize) -> NativeRetriever {
    if let Ok(bytes) = std::fs::read(index_path) {
        if bytes.len() >= 36 {
            let magic = u32::from_le_bytes(bytes[0..4].try_into().unwrap());
            let file_dim = u64::from_le_bytes(bytes[4..12].try_into().unwrap()) as usize;
            let count = u64::from_le_bytes(bytes[28..36].try_into().unwrap()) as usize;
            if magic == 0xAE615001 && file_dim > 0 {
                if let Ok(fresh) = NativeRetriever::new(dim, 16, 128) {
                    let mut pos = 36usize;
                    let mut ok = true;
                    let read_str = |buf: &[u8], p: &mut usize| -> Option<String> {
                        if *p + 4 > buf.len() {
                            return None;
                        }
                        let n = u32::from_le_bytes(buf[*p..*p + 4].try_into().ok()?) as usize;
                        *p += 4;
                        if *p + n > buf.len() {
                            return None;
                        }
                        let s = String::from_utf8_lossy(&buf[*p..*p + n]).into_owned();
                        *p += n;
                        Some(s)
                    };
                    for i in 0..count {
                        if pos + 24 > bytes.len() {
                            ok = false;
                            break;
                        }
                        let cid = u64::from_le_bytes(bytes[pos..pos + 8].try_into().unwrap());
                        let sb = u64::from_le_bytes(bytes[pos + 8..pos + 16].try_into().unwrap()) as usize;
                        let eb = u64::from_le_bytes(bytes[pos + 16..pos + 24].try_into().unwrap()) as usize;
                        pos += 24;
                        let (Some(ds), Some(src), Some(sec), Some(raw_txt)) = (
                            read_str(&bytes, &mut pos),
                            read_str(&bytes, &mut pos),
                            read_str(&bytes, &mut pos),
                            read_str(&bytes, &mut pos),
                        ) else {
                            ok = false;
                            break;
                        };
                        let vec_bytes = file_dim * 4;
                        if pos + vec_bytes > bytes.len() {
                            ok = false;
                            break;
                        }
                        pos += vec_bytes;

                        let txt = if src.to_lowercase().ends_with(".pdf") {
                            clean_pdf_page_text(&raw_txt)
                        } else {
                            raw_txt
                        };
                        let _ = eb;
                        let new_eb = sb + txt.len();
                        let vec = deterministic_hash_embedding(&txt, dim);
                        let ch = Chunk {
                            chunk_id: cid,
                            parent_doc_id: 0,
                            start_byte: sb,
                            end_byte: new_eb,
                            chunk_index: i as u32,
                            section_path: sec,
                            text: txt,
                        };
                        if fresh.upsert(&ds, &ch, &src, &vec).is_err() {
                            ok = false;
                            break;
                        }
                    }
                    if ok {
                        let _ = fresh.save(index_path);
                        return fresh;
                    }
                }
            }
        }
    }
    NativeRetriever::load_or_create(index_path, dim, 16, 128)
        .expect("Failed to initialize native C++20 HybridRetriever")
}

#[derive(Deserialize)]
struct JsonReportExtractRequest {
    filename: String,
    content_base64: String,
    #[serde(default)]
    session_id: Option<String>,
}

async fn list_medical_sessions(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<Vec<crate::intake::SessionListItem>>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;
    let owner_id = extract_user_id(&headers, state.require_user_id)?;
    let list = state
        .sessions
        .list_sessions_for_owner(owner_id.as_deref(), 20)
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("failed listing medical sessions: {}", e) })),
            )
        })?;
    Ok(Json(list))
}

async fn create_medical_session(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    req: Option<Json<StartSessionRequest>>,
) -> Result<Json<crate::intake::SessionSnapshot>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;
    let owner_id = extract_user_id(&headers, state.require_user_id)?;
    let body = req.map(|Json(v)| v).unwrap_or_default();
    let snap = state
        .sessions
        .create_session_for_owner(&body, owner_id.as_deref())
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("failed creating medical session: {}", e) })),
            )
        })?;
    Ok(Json(snap))
}

async fn get_medical_session(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(session_id): Path<String>,
) -> Result<Json<crate::intake::SessionSnapshot>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;
    let owner_id = extract_user_id(&headers, state.require_user_id)?;
    let snap = state
        .sessions
        .get_session_for_owner(&session_id, owner_id.as_deref())
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("session lookup failed: {}", e) })),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                Json(json!({ "error": "medical session not found" })),
            )
        })?;
    Ok(Json(snap))
}

async fn medical_session_turn(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(session_id): Path<String>,
    Json(req): Json<MedicalTurnRequest>,
) -> Result<Json<crate::intake::MedicalTurnResponse>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;
    let owner_id = extract_user_id(&headers, state.require_user_id)?;
    let resp = state
        .sessions
        .process_turn_for_owner(
            &session_id,
            owner_id.as_deref(),
            &req,
            &state.retriever,
            &state.embedder,
            &state.doctors,
            &state.default_provider,
        )
        .await
        .map_err(|e| match e {
            crate::intake::IntakeError::SessionNotFound(_) => (
                StatusCode::NOT_FOUND,
                Json(json!({ "error": e.to_string() })),
            ),
            _ => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            ),
        })?;
    Ok(Json(resp))
}

async fn extract_medical_report_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    req: Request,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;
    let owner_id = extract_user_id(&headers, state.require_user_id)?;

    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    let (filename, raw_bytes, session_id): (String, Vec<u8>, Option<String>) =
        if content_type.starts_with("multipart/form-data") {
            let mut multipart = Multipart::from_request(req, &state).await.map_err(|e| {
                (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": format!("multipart error: {}", e) })),
                )
            })?;
            let mut fname: Option<String> = None;
            let mut bytes: Option<Vec<u8>> = None;
            let mut sid: Option<String> = None;
            while let Some(field) = multipart.next_field().await.map_err(|e| {
                (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": format!("multipart field error: {}", e) })),
                )
            })? {
                match field.name().unwrap_or_default() {
                    "file" => {
                        if let Some(f) = field.file_name() {
                            if !f.trim().is_empty() {
                                fname = Some(f.trim().to_string());
                            }
                        }
                        let data = field.bytes().await.map_err(|e| {
                            (
                                StatusCode::BAD_REQUEST,
                                Json(json!({ "error": format!("failed reading file: {}", e) })),
                            )
                        })?;
                        bytes = Some(data.to_vec());
                    }
                    "session_id" => {
                        let txt = field.text().await.unwrap_or_default();
                        if !txt.trim().is_empty() {
                            sid = Some(txt.trim().to_string());
                        }
                    }
                    _ => {}
                }
            }
            let b = bytes.ok_or_else(|| {
                (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "Missing multipart 'file' field" })),
                )
            })?;
            (fname.unwrap_or_else(|| "report.bin".to_string()), b, sid)
        } else {
            let Json(payload) = Json::<JsonReportExtractRequest>::from_request(req, &state)
                .await
                .map_err(|e| {
                    (
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "error": format!("invalid report JSON: {}", e) })),
                    )
                })?;
            let b64_clean = payload
                .content_base64
                .split_once(',')
                .map(|(_, rhs)| rhs)
                .unwrap_or(&payload.content_base64)
                .trim();
            let decoded = base64::engine::general_purpose::STANDARD
                .decode(b64_clean)
                .map_err(|e| {
                    (
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "error": format!("invalid base64 payload: {}", e) })),
                    )
                })?;
            (payload.filename, decoded, payload.session_id)
        };

    let extracted = extract_report(&raw_bytes, &filename).map_err(|e| match e {
        OcrError::EmptyPayload | OcrError::TooLarge | OcrError::UnsupportedFormat => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": e.to_string() })),
        ),
        _ => (
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(json!({ "error": e.to_string() })),
        ),
    })?;

    let mut attached_to_session = false;
    if let Some(sid) = session_id {
        state
            .sessions
            .attach_report_for_owner(&sid, &extracted, owner_id.as_deref())
            .map_err(|e| match e {
                crate::intake::IntakeError::SessionNotFound(_) => (
                    StatusCode::NOT_FOUND,
                    Json(json!({ "error": e.to_string() })),
                ),
                _ => (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": e.to_string() })),
                ),
            })?;
        attached_to_session = true;
    }

    Ok(Json(json!({
        "report": extracted,
        "attached_to_session": attached_to_session,
    })))
}

async fn list_medical_doctors(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(params_in): Query<DoctorSearchParams>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;
    let doctors = state
        .doctors
        .find_available(&params_in)
        .await
        .map_err(|e| {
            (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": e.to_string() })),
            )
        })?;
    Ok(Json(json!({
        "backend": state.doctors.mode_name(),
        "count": doctors.len(),
        "doctors": doctors,
    })))
}

async fn book_medical_appointment(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(req): Json<BookAppointmentRequest>,
) -> Result<Json<crate::doctors::BookAppointmentResponse>, (StatusCode, Json<serde_json::Value>)> {
    check_auth(&headers, &state)?;
    let resp = state.doctors.book_slot(&req).await.map_err(|e| match e {
        DoctorError::SlotNotFound(_) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": e.to_string() })),
        ),
        DoctorError::SlotAlreadyBooked(_) => (
            StatusCode::CONFLICT,
            Json(json!({ "error": e.to_string() })),
        ),
        _ => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": e.to_string() })),
        ),
    })?;
    Ok(Json(resp))
}

fn ensure_parent_dir(file_path: &str) {
    if let Some(parent) = std::path::Path::new(file_path).parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
}

fn fnv1a64_chunk_id(source_id: &str, start_byte: usize, end_byte: usize, text: &str) -> u64 {
    const OFFSET: u64 = 14695981039346656037;
    const PRIME: u64 = 1099511628211;
    let mut h = OFFSET;
    for b in source_id.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(PRIME);
    }
    for val in [start_byte as u64, end_byte as u64] {
        for b in val.to_le_bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(PRIME);
        }
    }
    for b in text.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(PRIME);
    }
    h
}

#[derive(Deserialize)]
struct BatchJsonlRecord {
    source_id: String,
    #[serde(default)]
    section_path: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    start_byte: Option<usize>,
    #[serde(default)]
    end_byte: Option<usize>,
    #[serde(default)]
    chunk_id: Option<u64>,
    #[serde(default)]
    vector: Option<Vec<f32>>,
}

fn flag_value<'a>(args: &'a [String], key: &str) -> Option<&'a str> {
    args.windows(2)
        .find(|w| w[0] == key)
        .map(|w| w[1].as_str())
}

fn run_batch_ingest(args: &[String]) {
    let jsonl_path = flag_value(args, "--batch-ingest")
        .expect("usage: --batch-ingest <jsonl_path> --dataset <id> --index <bin_path>");
    let dataset_id = flag_value(args, "--dataset").unwrap_or("medical_kb");
    let default_idx = env::var("AEGIS_INDEX_PATH").unwrap_or_else(|_| "./data/medical_index.bin".into());
    let index_path = flag_value(args, "--index").unwrap_or(&default_idx);
    let max_bytes: usize = flag_value(args, "--max-bytes")
        .and_then(|s| s.parse().ok())
        .unwrap_or(2400);
    let overlap_bytes: usize = flag_value(args, "--overlap-bytes")
        .and_then(|s| s.parse().ok())
        .unwrap_or(200);
    let checkpoint_every: usize = flag_value(args, "--checkpoint-every")
        .and_then(|s| s.parse().ok())
        .unwrap_or(2500);

    let dim: usize = env::var("AEGIS_EMBED_DIM")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(768);

    ensure_parent_dir(index_path);
    let retriever = NativeRetriever::load_or_create(index_path, dim, 16, 128)
        .expect("Failed to open/create C++20 HybridRetriever");
    let embedder = LocalEmbedder::from_env(dim);

    let file = std::fs::File::open(jsonl_path)
        .unwrap_or_else(|e| panic!("Failed to open JSONL {}: {}", jsonl_path, e));
    let reader = BufReader::new(file);

    println!(
        "[BATCH-INGEST] source={} dataset={} index={} backend={} max_bytes={}",
        jsonl_path,
        dataset_id,
        index_path,
        embedder.backend_name(),
        max_bytes
    );

    let t0 = Instant::now();
    let mut pending_chunks: Vec<(Chunk, String)> = Vec::with_capacity(64);
    let mut total_docs = 0usize;
    let mut total_chunks = 0usize;

    let flush_pending = |pending: &mut Vec<(Chunk, String)>, count: &mut usize| {
        if pending.is_empty() {
            return;
        }
        let text_refs: Vec<&str> = pending.iter().map(|(c, _)| c.text.as_str()).collect();
        let vecs = embedder.embed_batch(&text_refs);
        for ((ch, src), vec) in pending.iter().zip(vecs.iter()) {
            if let Err(e) = retriever.upsert(dataset_id, ch, src, vec) {
                eprintln!("[BATCH-INGEST] upsert failed for {}: {}", src, e);
            } else {
                *count += 1;
            }
        }
        pending.clear();
    };

    for (line_no, line_res) in reader.lines().enumerate() {
        let Ok(raw) = line_res else {
            continue;
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let rec: BatchJsonlRecord = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(e) => {
                eprintln!("[BATCH-INGEST] skipping line {}: {}", line_no + 1, e);
                continue;
            }
        };
        total_docs += 1;

        if let (Some(txt), Some(vec)) = (&rec.text, &rec.vector) {
            if vec.len() == dim {
                let sb = rec.start_byte.unwrap_or(0);
                let eb = rec.end_byte.unwrap_or(sb + txt.len());
                let ch = Chunk {
                    chunk_id: rec
                        .chunk_id
                        .unwrap_or_else(|| fnv1a64_chunk_id(&rec.source_id, sb, eb, txt)),
                    parent_doc_id: 0,
                    start_byte: sb,
                    end_byte: eb,
                    chunk_index: total_chunks as u32,
                    section_path: rec.section_path.unwrap_or_else(|| "Section".to_string()),
                    text: txt.clone(),
                };
                if let Err(e) = retriever.upsert(dataset_id, &ch, &rec.source_id, vec) {
                    eprintln!("[BATCH-INGEST] upsert failed: {}", e);
                } else {
                    total_chunks += 1;
                }
            }
        } else if let Some(txt) = rec.text {
            let sb = rec.start_byte.unwrap_or(0);
            let eb = rec.end_byte.unwrap_or(sb + txt.len());
            let ch = Chunk {
                chunk_id: rec
                    .chunk_id
                    .unwrap_or_else(|| fnv1a64_chunk_id(&rec.source_id, sb, eb, &txt)),
                parent_doc_id: 0,
                start_byte: sb,
                end_byte: eb,
                chunk_index: (total_chunks + pending_chunks.len()) as u32,
                section_path: rec.section_path.unwrap_or_else(|| "Section".to_string()),
                text: txt,
            };
            pending_chunks.push((ch, rec.source_id));
            if pending_chunks.len() >= 16 {
                flush_pending(&mut pending_chunks, &mut total_chunks);
            }
        } else if let Some(body) = rec.content {
            let mode = parse_chunk_mode(rec.mode.as_deref());
            if let Ok(chunks) = chunk_text(
                &rec.source_id,
                &body,
                Some(max_bytes),
                Some(overlap_bytes),
                mode,
            ) {
                for ch in chunks {
                    pending_chunks.push((ch, rec.source_id.clone()));
                    if pending_chunks.len() >= 16 {
                        flush_pending(&mut pending_chunks, &mut total_chunks);
                    }
                }
            }
        }

        if total_chunks > 0 && total_chunks % checkpoint_every == 0 && pending_chunks.is_empty() {
            let _ = retriever.save(index_path);
            let elapsed = t0.elapsed().as_secs_f64().max(0.001);
            println!(
                "[BATCH-INGEST] checkpoint docs={} chunks={} ({:.1} chunks/s)",
                total_docs,
                total_chunks,
                total_chunks as f64 / elapsed
            );
        }
    }

    flush_pending(&mut pending_chunks, &mut total_chunks);
    retriever
        .save(index_path)
        .expect("Failed saving final C++20 v3 binary index");
    let elapsed = t0.elapsed().as_secs_f64().max(0.001);
    println!(
        "[BATCH-INGEST DONE] docs={} chunks={} dataset_total={} elapsed={:.2}s ({:.1} chunks/s) saved={}",
        total_docs,
        total_chunks,
        retriever.count(Some(dataset_id)).unwrap_or(0),
        elapsed,
        total_chunks as f64 / elapsed,
        index_path
    );
}

fn main() {
    load_dotenv_if_present();
    let args: Vec<String> = env::args().collect();
    if args.iter().any(|a| a == "--batch-ingest") {
        tracing_subscriber::fmt()
            .with_env_filter(env::var("RUST_LOG").unwrap_or_else(|_| "info".into()))
            .init();
        run_batch_ingest(&args);
        return;
    }

    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("Failed to build Tokio runtime")
        .block_on(async_main());
}

async fn async_main() {
    tracing_subscriber::fmt()
        .with_env_filter(env::var("RUST_LOG").unwrap_or_else(|_| "info".into()))
        .init();

    let dim: usize = env::var("AEGIS_EMBED_DIM")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(768);
    let index_path = env::var("AEGIS_INDEX_PATH").unwrap_or_else(|_| "./aegis_index.bin".into());
    ensure_parent_dir(&index_path);
    let port: u16 = env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8080);

    let retriever = load_and_sync_local_index(&index_path, dim);
    let embedder = LocalEmbedder::from_env(dim);
    let doctors = DoctorDirectory::from_env().expect("Failed to initialize DoctorDirectory");
    let sessions =
        MedicalSessionManager::from_env().expect("Failed to initialize MedicalSessionManager");

    let agent_api_key = env::var("AEGIS_API_KEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let allow_unauth_dev = env::var("AEGIS_ALLOW_UNAUTHENTICATED_DEV")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    let require_user_id = env::var("AEGIS_REQUIRE_USER_ID")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    if agent_api_key.is_none() && !allow_unauth_dev {
        warn!("AEGIS_API_KEY is unset; authenticated endpoints will fail closed (503) until AEGIS_API_KEY is configured.");
    }

    let state = Arc::new(AppState {
        retriever,
        embedder,
        doctors,
        sessions,
        default_provider: load_default_provider_from_env(),
        agent_api_key,
        allow_unauth_dev,
        require_user_id,
        index_path,
        default_persona: env::var("AEGIS_AGENT_PERSONA").ok(),
    });

    let allowed_origins: Vec<HeaderValue> = env::var("AEGIS_ALLOWED_ORIGINS")
        .unwrap_or_else(|_| "http://localhost:5173,http://127.0.0.1:5173".into())
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "*")
        .filter_map(|origin| HeaderValue::from_str(origin).ok())
        .collect();

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(allowed_origins))
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            HeaderName::from_static("x-aegis-key"),
            HeaderName::from_static("x-user-id"),
        ]);

    let standard_routes = Router::new()
        .route("/v1/health", get(health))
        .route("/v1/datasets/:dataset_id/ingest", post(ingest_dataset))
        .route("/v1/datasets/:dataset_id/ingest/pdf", post(ingest_pdf))
        .route("/v1/datasets/:dataset_id/ingest/sqlite", post(ingest_sqlite))
        .route("/v1/agent/query", post(query_agent))
        .route("/v1/agent/stream", post(stream_agent))
        .route("/v1/agent/export", post(export_agent_report))
        .route("/v1/medical/sessions", get(list_medical_sessions).post(create_medical_session))
        .route("/v1/medical/sessions/:session_id", get(get_medical_session))
        .route("/v1/medical/sessions/:session_id/turn", post(medical_session_turn))
        .route(
            "/v1/medical/reports/extract",
            post(extract_medical_report_handler),
        )
        .route("/v1/medical/doctors", get(list_medical_doctors))
        .route(
            "/v1/medical/appointments/book",
            post(book_medical_appointment),
        )
        .nest_service("/widget", ServeDir::new("../../web"))
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024));

    let upload_routes = Router::new()
        .route(
            "/v1/datasets/:dataset_id/ingest/pdf/upload",
            post(ingest_pdf_upload),
        )
        .layer(DefaultBodyLimit::max(256 * 1024 * 1024));

    let app = Router::new()
        .merge(standard_routes)
        .merge(upload_routes)
        .layer(cors)
        .with_state(state);

    let bind_ip: IpAddr = env::var("AEGIS_BIND_HOST")
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
    let addr = SocketAddr::new(bind_ip, port);
    info!("AegisRAG v0.4 server listening on http://{}", addr);
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    axum::serve(listener, app).await.expect("Server error");
}

#[cfg(test)]
mod auth_tests {
    use super::*;

    #[test]
    fn check_auth_key_fails_closed_when_secret_missing() {
        let headers = HeaderMap::new();
        let err = check_auth_key(&headers, &None, false).unwrap_err();
        assert_eq!(err.0, StatusCode::SERVICE_UNAVAILABLE);
        assert!(check_auth_key(&headers, &None, true).is_ok());
    }

    #[test]
    fn check_auth_key_verifies_constant_time_match() {
        let secret = Some("super-secret-key".to_string());
        let empty = HeaderMap::new();
        assert_eq!(
            check_auth_key(&empty, &secret, false).unwrap_err().0,
            StatusCode::UNAUTHORIZED
        );

        let mut bad = HeaderMap::new();
        bad.insert("x-aegis-key", HeaderValue::from_static("wrong-key"));
        assert_eq!(
            check_auth_key(&bad, &secret, false).unwrap_err().0,
            StatusCode::UNAUTHORIZED
        );

        let mut good = HeaderMap::new();
        good.insert("x-aegis-key", HeaderValue::from_static("super-secret-key"));
        assert!(check_auth_key(&good, &secret, false).is_ok());
    }

    #[test]
    fn extract_user_id_enforces_required_flag() {
        let empty = HeaderMap::new();
        assert!(extract_user_id(&empty, false).unwrap().is_none());
        assert_eq!(
            extract_user_id(&empty, true).unwrap_err().0,
            StatusCode::UNAUTHORIZED
        );

        let mut valid = HeaderMap::new();
        valid.insert("x-user-id", HeaderValue::from_static("user-123"));
        assert_eq!(
            extract_user_id(&valid, true).unwrap().as_deref(),
            Some("user-123")
        );
    }
}
