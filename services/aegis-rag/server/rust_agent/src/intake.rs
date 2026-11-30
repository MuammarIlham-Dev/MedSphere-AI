use std::env;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::doctors::{DoctorDirectory, DoctorMatch, DoctorSearchParams};
use crate::embedder::LocalEmbedder;
use crate::ffi::NativeRetriever;
use crate::formatter::{format_verified_answer, ResponseFormat};
use crate::llm::{LlmProvider, ProviderConfig, UniversalProvider};
use crate::ocr::ExtractedReport;
use crate::triage::{evaluate_triage, TriageDecision, UrgencyLevel};
use crate::verifier::{
    build_strict_system_prompt, build_user_prompt, verify_llm_output, StrictnessMode,
    VerificationReport, VerifiedAnswer, VerifiedCitation,
};

pub const MEDICAL_DISCLAIMER: &str =
    "MedSphere AI Medical Assistant (AegisRAG) provides educational health information grounded in open clinical references (StatPearls, MedlinePlus, WHO). \
    It does NOT provide a medical diagnosis, prescription, or substitute for in-person clinical evaluation by a licensed physician.";

#[derive(Debug, Error)]
pub enum IntakeError {
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("session not found: {0}")]
    SessionNotFound(String),
    #[error("retriever error: {0}")]
    Retriever(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AttachedReportSummary {
    pub filename: String,
    pub extraction_method: String,
    pub impression_lines: Vec<String>,
    pub abnormal_labs: Vec<String>,
    pub critical_flags: Vec<String>,
    pub text_excerpt: String,
}

impl From<&ExtractedReport> for AttachedReportSummary {
    fn from(r: &ExtractedReport) -> Self {
        let excerpt: String = r.extracted_text.chars().take(1200).collect();
        Self {
            filename: r.filename.clone(),
            extraction_method: r.extraction_method.clone(),
            impression_lines: r.highlights.impression_lines.clone(),
            abnormal_labs: r.highlights.abnormal_labs.clone(),
            critical_flags: r.highlights.critical_flags.clone(),
            text_excerpt: excerpt,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct IntakeState {
    pub chief_complaint: Option<String>,
    pub age: Option<u8>,
    pub biological_sex: Option<String>,
    pub duration: Option<String>,
    pub severity: Option<u8>,
    pub associated_symptoms: Option<Vec<String>>,
    pub medical_history_and_meds: Option<String>,
    #[serde(default)]
    pub attached_reports: Vec<AttachedReportSummary>,
    #[serde(default)]
    pub last_prompted_field: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct IntakePatch {
    pub chief_complaint: Option<String>,
    pub age: Option<u8>,
    pub biological_sex: Option<String>,
    pub duration: Option<String>,
    pub severity: Option<u8>,
    pub associated_symptoms: Option<Vec<String>>,
    pub medical_history_and_meds: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatTurnRecord {
    pub role: String,
    pub message: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FollowUpPrompt {
    pub field: String,
    pub multi_select: bool,
    pub options: Vec<String>,
    pub allow_custom: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionListItem {
    pub session_id: String,
    pub status: String,
    pub chief_complaint: Option<String>,
    pub progress_pct: u8,
    pub urgency: String,
    pub recommended_specialties: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionSnapshot {
    pub session_id: String,
    pub status: String,
    pub progress_pct: u8,
    pub intake_state: IntakeState,
    pub missing_fields: Vec<String>,
    pub turns: Vec<ChatTurnRecord>,
    #[serde(default)]
    pub triage: Option<TriageDecision>,
    #[serde(default)]
    pub follow_up_prompt: Option<FollowUpPrompt>,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct StartSessionRequest {
    pub initial_message: Option<String>,
    pub intake_patch: Option<IntakePatch>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct MedicalTurnRequest {
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub intake_patch: Option<IntakePatch>,
    #[serde(default)]
    pub dataset_id: Option<String>,
    #[serde(default)]
    pub top_k: Option<usize>,
    #[serde(default)]
    pub min_dense_score: Option<f32>,
    #[serde(default)]
    pub min_sparse_score: Option<f32>,
    #[serde(default)]
    pub strictness: Option<StrictnessMode>,
    #[serde(default)]
    pub telehealth_only: Option<bool>,
    #[serde(default)]
    pub provider: Option<ProviderConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MedicalTurnResponse {
    pub session_id: String,
    pub status: String, /* "NEEDS_INTAKE" | "EMERGENCY_ESCALATION" | "TRIAGE_COMPLETE" | "EVIDENCE_ONLY_LLM_UNAVAILABLE" */
    pub urgency: UrgencyLevel,
    pub progress_pct: u8,
    pub missing_fields: Vec<String>,
    pub assistant_message: String,
    pub intake_state: IntakeState,
    pub triage: TriageDecision,
    #[serde(default)]
    pub follow_up_prompt: Option<FollowUpPrompt>,
    pub verified_answer: Option<VerifiedAnswer>,
    pub matched_doctors: Vec<DoctorMatch>,
    pub llm_calls_used: u32,
    pub disclaimer: String,
}

#[derive(Clone)]
pub struct MedicalSessionManager {
    db_path: PathBuf,
    default_dataset_id: String,
}

impl MedicalSessionManager {
    pub fn from_env() -> Result<Self, IntakeError> {
        let db_path = PathBuf::from(
            env::var("AEGIS_SESSIONS_DB_PATH")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "./data/medical_sessions.db".to_string()),
        );
        let default_dataset_id = env::var("AEGIS_MEDICAL_DATASET")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "medical_kb".to_string());
        Self::new(db_path, default_dataset_id)
    }

    pub fn new(db_path: PathBuf, default_dataset_id: String) -> Result<Self, IntakeError> {
        let mgr = Self {
            db_path,
            default_dataset_id,
        };
        mgr.init_db()?;
        Ok(mgr)
    }

    fn open_conn(&self) -> Result<Connection, IntakeError> {
        if let Some(parent) = Path::new(&self.db_path).parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(&self.db_path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.busy_timeout(Duration::from_secs(5))?;
        Ok(conn)
    }

    fn init_db(&self) -> Result<(), IntakeError> {
        let conn = self.open_conn()?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS sessions (
                session_id TEXT PRIMARY KEY,
                owner_id TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL,
                intake_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS session_turns (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY(session_id) REFERENCES sessions(session_id)
            );
            CREATE INDEX IF NOT EXISTS idx_turns_sess ON session_turns(session_id, id);",
        )?;
        let mut stmt = conn.prepare("PRAGMA table_info(sessions)")?;
        let cols: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(1))?
            .collect::<Result<Vec<_>, _>>()?;
        if !cols.iter().any(|c| c == "owner_id") {
            conn.execute(
                "ALTER TABLE sessions ADD COLUMN owner_id TEXT NOT NULL DEFAULT ''",
                [],
            )?;
        }
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_sessions_owner ON sessions(owner_id, updated_at DESC)",
            [],
        )?;
        Ok(())
    }

    pub fn create_session(&self, req: &StartSessionRequest) -> Result<SessionSnapshot, IntakeError> {
        self.create_session_for_owner(req, None)
    }

    pub fn create_session_for_owner(
        &self,
        req: &StartSessionRequest,
        owner_id: Option<&str>,
    ) -> Result<SessionSnapshot, IntakeError> {
        let session_id = format!("med_{}", Uuid::new_v4());
        let owner = owner_id.map(|s| s.trim()).unwrap_or("");
        let mut state = IntakeState::default();
        if let Some(patch) = &req.intake_patch {
            apply_patch(&mut state, patch);
        }
        if let Some(msg) = &req.initial_message {
            if !msg.trim().is_empty() {
                merge_user_message_into_intake(&mut state, msg);
            }
        }
        let missing = compute_missing_fields(&state);
        let progress = compute_progress_pct(&missing);
        let status = "ACTIVE".to_string();

        let conn = self.open_conn()?;
        let intake_json = serde_json::to_string(&state)?;
        conn.execute(
            "INSERT INTO sessions (session_id, owner_id, status, intake_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, datetime('now'), datetime('now'))",
            params![session_id, owner, status, intake_json],
        )?;
        if let Some(msg) = &req.initial_message {
            if !msg.trim().is_empty() {
                conn.execute(
                    "INSERT INTO session_turns (session_id, role, message, created_at)
                     VALUES (?1, 'user', ?2, datetime('now'))",
                    params![session_id, msg.trim()],
                )?;
            }
        }

        self.get_session_for_owner(&session_id, owner_id)?
            .ok_or(IntakeError::SessionNotFound(session_id))
            .map(|mut s| {
                s.progress_pct = progress;
                s
            })
    }

    #[allow(dead_code)]
    pub fn get_session(&self, session_id: &str) -> Result<Option<SessionSnapshot>, IntakeError> {
        self.get_session_for_owner(session_id, None)
    }

    pub fn get_session_for_owner(
        &self,
        session_id: &str,
        owner_id: Option<&str>,
    ) -> Result<Option<SessionSnapshot>, IntakeError> {
        let conn = self.open_conn()?;
        let row: Option<(String, String)> = match owner_id {
            Some(owner) => conn
                .query_row(
                    "SELECT status, intake_json FROM sessions WHERE session_id = ?1 AND owner_id = ?2",
                    params![session_id, owner.trim()],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?,
            None => conn
                .query_row(
                    "SELECT status, intake_json FROM sessions WHERE session_id = ?1",
                    params![session_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?,
        };
        let Some((status, intake_json)) = row else {
            return Ok(None);
        };
        let state: IntakeState = serde_json::from_str(&intake_json)?;
        let missing = compute_missing_fields(&state);
        let progress_pct = compute_progress_pct(&missing);

        let mut stmt = conn.prepare(
            "SELECT role, message, created_at FROM session_turns
             WHERE session_id = ?1 ORDER BY id ASC",
        )?;
        let turn_rows = stmt.query_map(params![session_id], |r| {
            Ok(ChatTurnRecord {
                role: r.get(0)?,
                message: r.get(1)?,
                created_at: r.get(2)?,
            })
        })?;
        let mut turns = Vec::new();
        for t in turn_rows {
            turns.push(t?);
        }

        let triage = if state.chief_complaint.is_some() {
            let symptom_corpus = build_combined_symptom_text(&state, "");
            let report_corpus = build_combined_report_text(&state);
            Some(evaluate_triage(
                &symptom_corpus,
                state.age,
                state.biological_sex.as_deref(),
                state.severity,
                if report_corpus.is_empty() {
                    None
                } else {
                    Some(report_corpus.as_str())
                },
            ))
        } else {
            None
        };

        let follow_up_prompt = if status != "EMERGENCY_ESCALATION" && !missing.is_empty() {
            triage
                .as_ref()
                .map(|tr| build_follow_up_prompt(&missing[0], &state, tr))
        } else {
            None
        };

        Ok(Some(SessionSnapshot {
            session_id: session_id.to_string(),
            status,
            progress_pct,
            intake_state: state,
            missing_fields: missing,
            turns,
            triage,
            follow_up_prompt,
        }))
    }

    pub fn list_sessions_for_owner(
        &self,
        owner_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<SessionListItem>, IntakeError> {
        let conn = self.open_conn()?;
        let capped = limit.clamp(1, 50) as i64;
        let map_row = |session_id: String,
                       status: String,
                       intake_json: String,
                       created_at: String,
                       updated_at: String|
         -> SessionListItem {
            let state: IntakeState = serde_json::from_str(&intake_json).unwrap_or_default();
            let missing = compute_missing_fields(&state);
            let progress_pct = if status == "TRIAGE_COMPLETE" || status == "EVIDENCE_ONLY_LLM_UNAVAILABLE" {
                100
            } else {
                compute_progress_pct(&missing)
            };
            let (urgency, recommended_specialties) = if state.chief_complaint.is_some() {
                let symptom_corpus = build_combined_symptom_text(&state, "");
                let report_corpus = build_combined_report_text(&state);
                let tr = evaluate_triage(
                    &symptom_corpus,
                    state.age,
                    state.biological_sex.as_deref(),
                    state.severity,
                    if report_corpus.is_empty() {
                        None
                    } else {
                        Some(report_corpus.as_str())
                    },
                );
                let u = match tr.urgency {
                    UrgencyLevel::Emergency => "emergency",
                    UrgencyLevel::Urgent => "urgent",
                    UrgencyLevel::Routine => "routine",
                    UrgencyLevel::SelfCareInfo => "self_care_info",
                };
                (
                    u.to_string(),
                    tr.recommended_specialties
                        .into_iter()
                        .take(3)
                        .map(|s| s.specialty)
                        .collect(),
                )
            } else {
                ("routine".to_string(), Vec::new())
            };
            SessionListItem {
                session_id,
                status,
                chief_complaint: state.chief_complaint,
                progress_pct,
                urgency,
                recommended_specialties,
                created_at,
                updated_at,
            }
        };

        let mut items = Vec::new();
        match owner_id {
            Some(owner) => {
                let mut stmt = conn.prepare(
                    "SELECT session_id, status, intake_json, created_at, updated_at
                     FROM sessions
                     WHERE owner_id = ?1
                     ORDER BY updated_at DESC
                     LIMIT ?2",
                )?;
                let rows = stmt.query_map(params![owner.trim(), capped], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                    ))
                })?;
                for row in rows {
                    let (sid, st, ij, ca, ua) = row?;
                    items.push(map_row(sid, st, ij, ca, ua));
                }
            }
            None => {
                let mut stmt = conn.prepare(
                    "SELECT session_id, status, intake_json, created_at, updated_at
                     FROM sessions
                     ORDER BY updated_at DESC
                     LIMIT ?1",
                )?;
                let rows = stmt.query_map(params![capped], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                    ))
                })?;
                for row in rows {
                    let (sid, st, ij, ca, ua) = row?;
                    items.push(map_row(sid, st, ij, ca, ua));
                }
            }
        }
        Ok(items)
    }

    #[allow(dead_code)]
    pub fn attach_report(
        &self,
        session_id: &str,
        report: &ExtractedReport,
    ) -> Result<IntakeState, IntakeError> {
        self.attach_report_for_owner(session_id, report, None)
    }

    pub fn attach_report_for_owner(
        &self,
        session_id: &str,
        report: &ExtractedReport,
        owner_id: Option<&str>,
    ) -> Result<IntakeState, IntakeError> {
        let conn = self.open_conn()?;
        let intake_json: Option<String> = match owner_id {
            Some(owner) => conn
                .query_row(
                    "SELECT intake_json FROM sessions WHERE session_id = ?1 AND owner_id = ?2",
                    params![session_id, owner.trim()],
                    |r| r.get(0),
                )
                .optional()?,
            None => conn
                .query_row(
                    "SELECT intake_json FROM sessions WHERE session_id = ?1",
                    params![session_id],
                    |r| r.get(0),
                )
                .optional()?,
        };
        let Some(raw) = intake_json else {
            return Err(IntakeError::SessionNotFound(session_id.to_string()));
        };
        let mut state: IntakeState = serde_json::from_str(&raw)?;
        state.attached_reports.push(AttachedReportSummary::from(report));
        if state.chief_complaint.is_none() {
            state.chief_complaint = Some(format!("Review of uploaded report ({})", report.filename));
        }
        let updated = serde_json::to_string(&state)?;
        match owner_id {
            Some(owner) => {
                conn.execute(
                    "UPDATE sessions SET intake_json = ?1, updated_at = datetime('now') WHERE session_id = ?2 AND owner_id = ?3",
                    params![updated, session_id, owner.trim()],
                )?;
            }
            None => {
                conn.execute(
                    "UPDATE sessions SET intake_json = ?1, updated_at = datetime('now') WHERE session_id = ?2",
                    params![updated, session_id],
                )?;
            }
        }
        conn.execute(
            "INSERT INTO session_turns (session_id, role, message, created_at)
             VALUES (?1, 'system', ?2, datetime('now'))",
            params![
                session_id,
                format!(
                    "Attached medical report '{}' ({}, {} chars extracted)",
                    report.filename, report.extraction_method, report.char_count
                )
            ],
        )?;
        Ok(state)
    }

    fn save_session_state(
        &self,
        session_id: &str,
        status: &str,
        state: &IntakeState,
        user_msg: Option<&str>,
        assistant_msg: &str,
    ) -> Result<(), IntakeError> {
        let conn = self.open_conn()?;
        let intake_json = serde_json::to_string(state)?;
        conn.execute(
            "UPDATE sessions SET status = ?1, intake_json = ?2, updated_at = datetime('now') WHERE session_id = ?3",
            params![status, intake_json, session_id],
        )?;
        if let Some(u) = user_msg {
            let trimmed = u.trim();
            if !trimmed.is_empty() {
                conn.execute(
                    "INSERT INTO session_turns (session_id, role, message, created_at)
                     VALUES (?1, 'user', ?2, datetime('now'))",
                    params![session_id, trimmed],
                )?;
            }
        }
        conn.execute(
            "INSERT INTO session_turns (session_id, role, message, created_at)
             VALUES (?1, 'assistant', ?2, datetime('now'))",
            params![session_id, assistant_msg],
        )?;
        Ok(())
    }

    pub async fn process_turn(
        &self,
        session_id: &str,
        req: &MedicalTurnRequest,
        retriever: &NativeRetriever,
        embedder: &LocalEmbedder,
        doctors: &DoctorDirectory,
        default_provider: &Option<ProviderConfig>,
    ) -> Result<MedicalTurnResponse, IntakeError> {
        self.process_turn_for_owner(
            session_id,
            None,
            req,
            retriever,
            embedder,
            doctors,
            default_provider,
        )
        .await
    }

    pub async fn process_turn_for_owner(
        &self,
        session_id: &str,
        owner_id: Option<&str>,
        req: &MedicalTurnRequest,
        retriever: &NativeRetriever,
        embedder: &LocalEmbedder,
        doctors: &DoctorDirectory,
        default_provider: &Option<ProviderConfig>,
    ) -> Result<MedicalTurnResponse, IntakeError> {
        let Some(snapshot) = self.get_session_for_owner(session_id, owner_id)? else {
            return Err(IntakeError::SessionNotFound(session_id.to_string()));
        };
        let mut state = snapshot.intake_state;
        if let Some(patch) = &req.intake_patch {
            apply_patch(&mut state, patch);
        }
        if !req.message.trim().is_empty() {
            merge_user_message_into_intake(&mut state, &req.message);
        }

        let symptom_corpus = build_combined_symptom_text(&state, &req.message);
        let report_corpus = build_combined_report_text(&state);
        let triage = evaluate_triage(
            &symptom_corpus,
            state.age,
            state.biological_sex.as_deref(),
            state.severity,
            if report_corpus.is_empty() {
                None
            } else {
                Some(report_corpus.as_str())
            },
        );

        let missing = compute_missing_fields(&state);
        let progress_pct = compute_progress_pct(&missing);

        // 1. Deterministic Emergency Red-Flag Gate FIRST (0 LLM calls)
        if triage.emergency_triggered {
            let er_docs = match_doctors_for_triage(doctors, &triage, req.telehealth_only).await;
            let msg = triage
                .emergency_instructions
                .clone()
                .unwrap_or_else(|| "Seek immediate emergency medical care.".to_string());
            self.save_session_state(
                session_id,
                "EMERGENCY_ESCALATION",
                &state,
                Some(&req.message),
                &msg,
            )?;
            return Ok(MedicalTurnResponse {
                session_id: session_id.to_string(),
                status: "EMERGENCY_ESCALATION".to_string(),
                urgency: UrgencyLevel::Emergency,
                progress_pct,
                missing_fields: missing,
                assistant_message: msg,
                intake_state: state,
                triage,
                follow_up_prompt: None,
                verified_answer: None,
                matched_doctors: er_docs,
                llm_calls_used: 0,
                disclaimer: MEDICAL_DISCLAIMER.to_string(),
            });
        }

        // 2. Mandatory Multi-Turn Clinical Intake Check (0 LLM calls)
        if !missing.is_empty() {
            let (next_field, prompt) = next_intake_question(&missing, &state);
            let follow_up_prompt = Some(build_follow_up_prompt(&missing[0], &state, &triage));
            state.last_prompted_field = Some(next_field);
            self.save_session_state(
                session_id,
                "NEEDS_INTAKE",
                &state,
                Some(&req.message),
                &prompt,
            )?;
            return Ok(MedicalTurnResponse {
                session_id: session_id.to_string(),
                status: "NEEDS_INTAKE".to_string(),
                urgency: triage.urgency,
                progress_pct,
                missing_fields: missing,
                assistant_message: prompt,
                intake_state: state,
                triage,
                follow_up_prompt,
                verified_answer: None,
                matched_doctors: Vec::new(),
                llm_calls_used: 0,
                disclaimer: MEDICAL_DISCLAIMER.to_string(),
            });
        }

        // 3. Complete Clinical Triage: PubMedBERT + C++20 Hybrid Search + Strict Messenger + Doctor Match
        let clinical_query = build_clinical_search_query(&state, &triage, &req.message);
        let dataset_id = req
            .dataset_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&self.default_dataset_id);
        let top_k = req.top_k.unwrap_or(5).clamp(1, 10);
        let min_dense = req.min_dense_score.unwrap_or(0.35);
        let min_sparse = req.min_sparse_score.unwrap_or(0.80);

        let q_vec = embedder.embed(&clinical_query);
        let mut retrieval = retriever
            .search(
                dataset_id,
                &clinical_query,
                Some(&q_vec),
                (top_k + 5).min(12),
                min_dense,
                min_sparse,
                60.0,
            )
            .map_err(|e| IntakeError::Retriever(e.to_string()))?;
        filter_sex_incongruent_hits(&mut retrieval.hits, state.biological_sex.as_deref());
        retrieval.hits.truncate(top_k);

        let matched_doctors = match_doctors_for_triage(doctors, &triage, req.telehealth_only).await;
        let top_specialty = triage
            .recommended_specialties
            .first()
            .map(|s| s.specialty.as_str())
            .unwrap_or("Internal Medicine / Primary Care");

        let mut llm_calls_used = 0u32;
        let strictness = req.strictness.unwrap_or(StrictnessMode::DropUngrounded);

        let provider_cfg = req.provider.clone().or_else(|| default_provider.clone());
        let (final_status, assistant_message, verified_answer) = if retrieval.hits.is_empty()
            || retrieval.abstained
        {
            let msg = format!(
                "Your clinical intake is complete. No exact matching medical guideline chunk cleared the local relevance floor in dataset '{}', so no automated guideline claims were generated. Recommended next step: consult a {} specialist using the available slots.",
                dataset_id, top_specialty
            );
            ("EVIDENCE_ONLY_LLM_UNAVAILABLE".to_string(), msg, None)
        } else if let Some(cfg) = provider_cfg {
            match UniversalProvider::new(cfg) {
                Ok(provider) => {
                    let persona = Some(
                        "You are AegisRAG Clinical Triage Messenger. Follow these strict clinical safety boundaries: \
                        NEVER state a definitive diagnosis, NEVER prescribe prescription drug dosages, summarize only \
                        educational possibilities and warning signs strictly present in <CONTEXT>, and always advise \
                        evaluation by a licensed human physician."
                    );
                    let sys_prompt = build_strict_system_prompt(persona);
                    let user_prompt = build_user_prompt(&clinical_query, &retrieval.hits);
                    llm_calls_used = 1;
                    match provider.generate_strict_json(&sys_prompt, &user_prompt).await {
                        Ok(raw_llm) => {
                            let mut va = verify_llm_output(&raw_llm, &retrieval.hits, strictness);
                            if va.status == "ANSWERED" && va.verification.verified_claims > 0 {
                                let formatted = format_verified_answer(
                                    &va,
                                    ResponseFormat::Markdown,
                                    "AegisRAG Clinical Triage & Pre-Visit Summary",
                                );
                                va.formatted_output = formatted;
                                va.response_format = "markdown".to_string();
                                let msg = format!(
                                    "{}\n\n**Recommended Specialist:** {} — Please review the available clinicians to book an in-person or telehealth evaluation.",
                                    va.answer, top_specialty
                                );
                                ("TRIAGE_COMPLETE".to_string(), msg, Some(va))
                            } else {
                                let fallback = build_evidence_fallback_answer(
                                    &state,
                                    &retrieval.hits,
                                    top_specialty,
                                    strictness,
                                );
                                (
                                    "EVIDENCE_ONLY_LLM_UNAVAILABLE".to_string(),
                                    fallback.answer.clone(),
                                    Some(fallback),
                                )
                            }
                        }
                        Err(_) => {
                            let fallback = build_evidence_fallback_answer(
                                &state,
                                &retrieval.hits,
                                top_specialty,
                                strictness,
                            );
                            (
                                "EVIDENCE_ONLY_LLM_UNAVAILABLE".to_string(),
                                fallback.answer.clone(),
                                Some(fallback),
                            )
                        }
                    }
                }
                Err(_) => {
                    let fallback = build_evidence_fallback_answer(
                        &state,
                        &retrieval.hits,
                        top_specialty,
                        strictness,
                    );
                    (
                        "EVIDENCE_ONLY_LLM_UNAVAILABLE".to_string(),
                        fallback.answer.clone(),
                        Some(fallback),
                    )
                }
            }
        } else {
            let fallback = build_evidence_fallback_answer(
                &state,
                &retrieval.hits,
                top_specialty,
                strictness,
            );
            (
                "EVIDENCE_ONLY_LLM_UNAVAILABLE".to_string(),
                fallback.answer.clone(),
                Some(fallback),
            )
        };

        self.save_session_state(
            session_id,
            &final_status,
            &state,
            Some(&req.message),
            &assistant_message,
        )?;

        Ok(MedicalTurnResponse {
            session_id: session_id.to_string(),
            status: final_status,
            urgency: triage.urgency,
            progress_pct: 100,
            missing_fields: Vec::new(),
            assistant_message,
            intake_state: state,
            triage,
            follow_up_prompt: None,
            verified_answer,
            matched_doctors,
            llm_calls_used,
            disclaimer: MEDICAL_DISCLAIMER.to_string(),
        })
    }
}

async fn match_doctors_for_triage(
    doctors: &DoctorDirectory,
    triage: &TriageDecision,
    telehealth_only: Option<bool>,
) -> Vec<DoctorMatch> {
    let mut matched = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    for rec in triage.recommended_specialties.iter().take(3) {
        if let Ok(list) = doctors
            .find_available(&DoctorSearchParams {
                specialty: Some(rec.specialty.clone()),
                telehealth_only,
                limit: Some(2),
            })
            .await
        {
            for d in list {
                if seen_ids.insert(d.doctor_id.clone()) {
                    matched.push(d);
                }
            }
        }
    }
    matched
}

fn build_evidence_fallback_answer(
    state: &IntakeState,
    hits: &[crate::ffi::RetrievedChunk],
    top_specialty: &str,
    strictness: StrictnessMode,
) -> VerifiedAnswer {
    let summary_bullets: Vec<String> = hits
        .iter()
        .take(3)
        .map(|h| {
            let clean: String = h.text.split_whitespace().collect::<Vec<_>>().join(" ");
            let snippet: String = clean.chars().take(240).collect();
            format!("[{} — {}] {}", h.source_id, h.section_path, snippet)
        })
        .collect();
    let ans = format!(
        "Intake Summary (Age: {}, Sex: {}, Duration: {}, Severity: {}/10): Retrieved verified clinical excerpts for {} review:\n{}",
        state.age.map(|a| a.to_string()).unwrap_or_else(|| "N/A".into()),
        state.biological_sex.as_deref().unwrap_or("N/A"),
        state.duration.as_deref().unwrap_or("N/A"),
        state.severity.map(|s| s.to_string()).unwrap_or_else(|| "N/A".into()),
        top_specialty,
        summary_bullets.join("\n")
    );
    let citations: Vec<VerifiedCitation> = hits
        .iter()
        .take(3)
        .map(|h| VerifiedCitation {
            chunk_id: h.chunk_id,
            source_id: h.source_id.clone(),
            section_path: h.section_path.clone(),
            start_byte: h.start_byte,
            end_byte: h.end_byte,
            verbatim_quote: h.text.chars().take(200).collect(),
            dense_score: h.dense_score,
            sparse_score: h.sparse_score,
            fused_score: h.fused_score,
        })
        .collect();

    let mut va = VerifiedAnswer {
        status: "ANSWERED".to_string(),
        abstention_reason: Some("EVIDENCE_ONLY_FALLBACK".to_string()),
        answer: ans,
        formatted_output: String::new(),
        response_format: "markdown".to_string(),
        citations,
        verification: VerificationReport {
            total_claims: 0,
            verified_claims: 0,
            rejected_claims: 0,
            strictness,
            claim_audits: Vec::new(),
        },
    };
    va.formatted_output = format_verified_answer(
        &va,
        ResponseFormat::Markdown,
        "AegisRAG Clinical Pre-Visit Evidence Summary",
    );
    va
}

fn apply_patch(state: &mut IntakeState, p: &IntakePatch) {
    if let Some(v) = &p.chief_complaint {
        let t = v.trim();
        if !t.is_empty() {
            state.chief_complaint = Some(t.to_string());
        }
    }
    if let Some(a) = p.age {
        if (1..=120).contains(&a) {
            state.age = Some(a);
        }
    }
    if let Some(s) = &p.biological_sex {
        let norm = normalize_sex(s);
        if let Some(val) = norm {
            state.biological_sex = Some(val);
        }
    }
    if let Some(d) = &p.duration {
        let t = d.trim();
        if !t.is_empty() {
            state.duration = Some(t.to_string());
        }
    }
    if let Some(sev) = p.severity {
        if (1..=10).contains(&sev) {
            state.severity = Some(sev);
        }
    }
    if let Some(assoc) = &p.associated_symptoms {
        let cleaned: Vec<String> = assoc
            .iter()
            .map(|x| x.trim().to_string())
            .filter(|x| !x.is_empty())
            .collect();
        if !cleaned.is_empty() {
            state.associated_symptoms = Some(cleaned);
        }
    }
    if let Some(hist) = &p.medical_history_and_meds {
        let t = hist.trim();
        if !t.is_empty() {
            state.medical_history_and_meds = Some(t.to_string());
        }
    }
}

fn normalize_sex(raw: &str) -> Option<String> {
    let l = raw.trim().to_lowercase();
    match l.as_str() {
        "male" | "m" | "man" | "boy" => Some("male".to_string()),
        "female" | "f" | "woman" | "girl" => Some("female".to_string()),
        "other" | "intersex" | "non-binary" | "prefer not to say" => Some("other".to_string()),
        _ => None,
    }
}

fn extract_u8_after_keywords(lower: &str, keys: &[&str], min_v: u8, max_v: u8) -> Option<u8> {
    for kw in keys {
        if let Some(pos) = lower.find(kw) {
            let after = &lower[pos + kw.len()..];
            let num_str: String = after
                .trim_start_matches(|c: char| !c.is_ascii_digit())
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if let Ok(v) = num_str.parse::<u16>() {
                if v >= min_v as u16 && v <= max_v as u16 {
                    return Some(v as u8);
                }
            }
        }
    }
    None
}

fn extract_age_from_text(lower: &str) -> Option<u8> {
    if let Some(a) = extract_u8_after_keywords(lower, &["age ", "age:", "i am ", "i'm "], 1, 120) {
        return Some(a);
    }
    let words: Vec<&str> = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    for (idx, w) in words.iter().enumerate() {
        if let Some(num_part) = w.strip_suffix("yo") {
            if let Ok(v) = num_part.parse::<u8>() {
                if (1..=120).contains(&v) {
                    return Some(v);
                }
            }
        }
        if idx + 1 < words.len() && matches!(words[idx + 1], "yo" | "yrs" | "year" | "years") {
            if let Ok(v) = w.parse::<u8>() {
                if (1..=120).contains(&v) {
                    return Some(v);
                }
            }
        }
    }
    None
}

fn extract_severity_from_text(lower: &str) -> Option<u8> {
    if let Some(idx) = lower.find("/10") {
        let before = &lower[..idx];
        let digits_rev: String = before
            .trim_end()
            .chars()
            .rev()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        let digits: String = digits_rev.chars().rev().collect();
        if let Ok(v) = digits.parse::<u8>() {
            if (1..=10).contains(&v) {
                return Some(v);
            }
        }
    }
    if let Some(s) = extract_u8_after_keywords(lower, &["severity ", "pain ", "level "], 1, 10) {
        return Some(s);
    }
    if lower.contains("severe") {
        return Some(8);
    }
    if lower.contains("moderate") {
        return Some(5);
    }
    if lower.contains("mild") {
        return Some(3);
    }
    None
}

fn extract_duration_from_text(lower: &str) -> Option<String> {
    if lower.contains("more than 2 weeks") {
        return Some("more than 2 weeks".to_string());
    }
    if lower.contains("about a week") {
        return Some("1 week".to_string());
    }
    if lower.contains("2–3 days") || lower.contains("2-3 days") || lower.contains("2 to 3 days") {
        return Some("2-3 days".to_string());
    }
    let words: Vec<&str> = lower.split_whitespace().collect();
    for i in 0..words.len() {
        let clean_unit = words[i].trim_matches(|c: char| !c.is_ascii_alphabetic());
        if matches!(
            clean_unit,
            "hour" | "hours" | "day" | "days" | "week" | "weeks" | "month" | "months" | "year" | "years"
        ) && i > 0
        {
            let prev = words[i - 1].trim_matches(|c: char| !c.is_ascii_alphanumeric());
            if prev.parse::<u32>().is_ok() || matches!(prev, "a" | "one" | "two" | "three" | "few" | "several") {
                return Some(format!("{} {}", prev, clean_unit));
            }
        }
    }
    if lower.contains("since yesterday") || lower.contains("yesterday") {
        return Some("1 day".to_string());
    }
    if lower.contains("today") || lower.contains("this morning") {
        return Some("less than 1 day".to_string());
    }
    None
}

fn is_negative_associated_reply(lower: &str) -> bool {
    matches!(
        lower.trim(),
        "none" | "no" | "no other symptoms" | "nothing" | "none of these" | "none of the above" | "not related"
    )
}

pub fn merge_user_message_into_intake(state: &mut IntakeState, message: &str) {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return;
    }
    let lower = trimmed.to_lowercase();

    if state.chief_complaint.is_none() {
        state.chief_complaint = Some(trimmed.to_string());
    }
    if state.age.is_none() {
        state.age = extract_age_from_text(&lower);
    }
    if state.biological_sex.is_none() {
        for tok in lower.split(|c: char| !c.is_ascii_alphabetic()) {
            if let Some(s) = normalize_sex(tok) {
                if matches!(tok, "female" | "male" | "woman" | "man") {
                    state.biological_sex = Some(s);
                    break;
                }
            }
        }
    }
    if state.duration.is_none() {
        state.duration = extract_duration_from_text(&lower);
    }
    if state.severity.is_none() {
        state.severity = extract_severity_from_text(&lower);
    }

    if let Some(prompted) = state.last_prompted_field.clone() {
        match prompted.as_str() {
            "age" if state.age.is_none() => {
                let digits: String = trimmed
                    .chars()
                    .skip_while(|c| !c.is_ascii_digit())
                    .take_while(|c| c.is_ascii_digit())
                    .collect();
                if let Ok(v) = digits.parse::<u8>() {
                    if (1..=120).contains(&v) {
                        state.age = Some(v);
                    }
                }
            }
            "biological_sex" if state.biological_sex.is_none() => {
                state.biological_sex = normalize_sex(trimmed);
            }
            "severity" if state.severity.is_none() => {
                let digits: String = trimmed
                    .chars()
                    .skip_while(|c| !c.is_ascii_digit())
                    .take_while(|c| c.is_ascii_digit())
                    .collect();
                if let Ok(v) = digits.parse::<u8>() {
                    if (1..=10).contains(&v) {
                        state.severity = Some(v);
                    }
                }
            }
            "associated_symptoms" if state.associated_symptoms.is_none() => {
                if is_negative_associated_reply(&lower) {
                    state.associated_symptoms = Some(vec!["none reported".to_string()]);
                } else {
                    let parts: Vec<String> = trimmed
                        .split(',')
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty() && !is_negative_associated_reply(&s.to_lowercase()))
                        .collect();
                    if parts.is_empty() {
                        state.associated_symptoms = Some(vec!["none reported".to_string()]);
                    } else {
                        state.associated_symptoms = Some(parts);
                    }
                }
            }
            "medical_history_and_meds" if state.medical_history_and_meds.is_none() => {
                state.medical_history_and_meds = Some(trimmed.to_string());
            }
            "duration" if state.duration.is_none() => {
                state.duration = Some(trimmed.to_string());
            }
            _ => {}
        }
        state.last_prompted_field = None;
    }

    if state.medical_history_and_meds.is_none()
        && (lower.contains("allergy")
            || lower.contains("allergies")
            || lower.contains("medication")
            || lower.contains("no chronic")
            || lower.contains("no known")
            || lower.contains("no history"))
    {
        state.medical_history_and_meds = Some(trimmed.to_string());
    }
}

pub fn build_follow_up_prompt(
    missing_field: &str,
    _state: &IntakeState,
    triage: &TriageDecision,
) -> FollowUpPrompt {
    let top_specialty = triage
        .recommended_specialties
        .iter()
        .find(|s| !s.specialty.eq_ignore_ascii_case("Emergency Medicine"))
        .map(|s| s.specialty.as_str())
        .unwrap_or("");

    match missing_field {
        "age" | "biological_sex" => FollowUpPrompt {
            field: "age_sex".to_string(),
            multi_select: false,
            options: Vec::new(),
            allow_custom: true,
        },
        "duration" => FollowUpPrompt {
            field: "duration".to_string(),
            multi_select: false,
            options: vec![
                "Started today".to_string(),
                "2–3 days".to_string(),
                "About a week".to_string(),
                "More than 2 weeks".to_string(),
            ],
            allow_custom: true,
        },
        "severity" => FollowUpPrompt {
            field: "severity".to_string(),
            multi_select: false,
            options: vec![
                "Mild (2/10)".to_string(),
                "Moderate (5/10)".to_string(),
                "Strong (7/10)".to_string(),
                "Severe (9/10)".to_string(),
            ],
            allow_custom: false,
        },
        "associated_symptoms" => {
            let options = match top_specialty {
                "Dermatology" => vec![
                    "Flaking or dandruff".to_string(),
                    "Redness or swelling".to_string(),
                    "Hair thinning or sores".to_string(),
                    "None of these".to_string(),
                ],
                "Nephrology & Urology" => vec![
                    "Fever or chills".to_string(),
                    "Frequent or urgent urination".to_string(),
                    "Cloudy or blood-tinged urine".to_string(),
                    "None of these".to_string(),
                ],
                "Pulmonology" => vec![
                    "Fever or chills".to_string(),
                    "Chest tightness or wheezing".to_string(),
                    "Mucus or phlegm".to_string(),
                    "None of these".to_string(),
                ],
                "Cardiology" => vec![
                    "Shortness of breath".to_string(),
                    "Dizziness or lightheadedness".to_string(),
                    "Sweating or nausea".to_string(),
                    "None of these".to_string(),
                ],
                "Gastroenterology" => vec![
                    "Nausea or vomiting".to_string(),
                    "Fever".to_string(),
                    "Diarrhea or constipation".to_string(),
                    "None of these".to_string(),
                ],
                "Neurology" => vec![
                    "Nausea or light sensitivity".to_string(),
                    "Dizziness or blurred vision".to_string(),
                    "Fever or neck stiffness".to_string(),
                    "None of these".to_string(),
                ],
                "Orthopedics" => vec![
                    "Swelling or stiffness".to_string(),
                    "Numbness or tingling".to_string(),
                    "Recent injury or fall".to_string(),
                    "None of these".to_string(),
                ],
                _ => vec![
                    "Fever or chills".to_string(),
                    "Nausea or fatigue".to_string(),
                    "Dizziness or headache".to_string(),
                    "None of these".to_string(),
                ],
            };
            FollowUpPrompt {
                field: "associated_symptoms".to_string(),
                multi_select: true,
                options,
                allow_custom: true,
            }
        }
        "medical_history_and_meds" => FollowUpPrompt {
            field: "medical_history_and_meds".to_string(),
            multi_select: true,
            options: vec![
                "Diabetes or high blood pressure".to_string(),
                "Asthma or drug allergies".to_string(),
                "Taking regular daily medications".to_string(),
                "None / No known conditions".to_string(),
            ],
            allow_custom: true,
        },
        _ => FollowUpPrompt {
            field: missing_field.to_string(),
            multi_select: false,
            options: Vec::new(),
            allow_custom: true,
        },
    }
}

pub fn compute_missing_fields(state: &IntakeState) -> Vec<String> {
    let mut missing = Vec::new();
    if state.chief_complaint.is_none() {
        missing.push("chief_complaint".to_string());
    }
    if state.age.is_none() {
        missing.push("age".to_string());
    }
    if state.biological_sex.is_none() {
        missing.push("biological_sex".to_string());
    }
    if state.duration.is_none() {
        missing.push("duration".to_string());
    }
    if state.severity.is_none() {
        missing.push("severity".to_string());
    }
    if state.associated_symptoms.is_none() {
        missing.push("associated_symptoms".to_string());
    }
    if state.medical_history_and_meds.is_none() {
        missing.push("medical_history_and_meds".to_string());
    }
    missing
}

fn compute_progress_pct(missing: &[String]) -> u8 {
    let total = 7u8;
    let done = total.saturating_sub(missing.len().min(total as usize) as u8);
    ((done as u16 * 100) / total as u16) as u8
}

fn next_intake_question(missing: &[String], _state: &IntakeState) -> (String, String) {
    let first = missing.first().map(|s| s.as_str()).unwrap_or("chief_complaint");
    let prompt = match first {
        "chief_complaint" => {
            "Before providing guidance, please describe your primary symptom or health concern (and optionally attach a written lab or radiology report)."
        }
        "age" | "biological_sex" => {
            "To tailor safe clinical guidance, please share your age and biological sex (e.g., 42 female), or fill in the intake panel."
        }
        "duration" => {
            "How long have these symptoms been present (for example: 2 days, 3 weeks, or since yesterday)?"
        }
        "severity" => {
            "How severe are your symptoms right now on a scale from 1 (very mild) to 10 (worst imaginable)?"
        }
        "associated_symptoms" => {
            "Are you experiencing any associated symptoms (such as fever, nausea, fatigue, shortness of breath, rash, or dizziness)? Reply 'none' if none apply."
        }
        "medical_history_and_meds" => {
            "Lastly, please list any existing medical conditions, regular medications, or drug allergies (or reply 'none')."
        }
        _ => "Please provide any remaining clinical intake details.",
    };
    (first.to_string(), prompt.to_string())
}

fn build_combined_symptom_text(state: &IntakeState, latest_message: &str) -> String {
    let mut parts = Vec::new();
    if let Some(cc) = &state.chief_complaint {
        parts.push(cc.clone());
    }
    if let Some(assoc) = &state.associated_symptoms {
        parts.push(assoc.join(", "));
    }
    if let Some(hist) = &state.medical_history_and_meds {
        parts.push(hist.clone());
    }
    if !latest_message.trim().is_empty() {
        parts.push(latest_message.trim().to_string());
    }
    parts.join("\n")
}

fn build_combined_report_text(state: &IntakeState) -> String {
    let mut out = String::new();
    for r in &state.attached_reports {
        if !r.impression_lines.is_empty() {
            out.push_str(&r.impression_lines.join("\n"));
            out.push('\n');
        }
        if !r.abnormal_labs.is_empty() {
            out.push_str(&r.abnormal_labs.join("\n"));
            out.push('\n');
        }
        if !r.text_excerpt.is_empty() {
            out.push_str(&r.text_excerpt);
            out.push('\n');
        }
    }
    out
}

fn is_negative_history(hist: &str) -> bool {
    let lower = hist.trim().to_lowercase();
    lower.is_empty()
        || matches!(lower.as_str(), "none" | "no" | "nil" | "n/a" | "na")
        || lower.contains("no chronic")
        || lower.contains("no known")
        || lower.contains("no medical history")
        || lower.contains("no history")
}

fn filter_sex_incongruent_hits(
    hits: &mut Vec<crate::ffi::RetrievedChunk>,
    biological_sex: Option<&str>,
) {
    let Some(sex) = biological_sex.map(|s| s.trim().to_lowercase()) else {
        return;
    };
    let blocked: &[&str] = if sex == "female" {
        &["prostate", "prostatitis", "bph", "testicular", "scrotal", "erectile"]
    } else if sex == "male" {
        &[
            "pregnancy",
            "pregnant",
            "ovarian",
            "uterine",
            "uterus",
            "vaginal",
            "cervix",
            "cervical cancer",
            "menstrual",
        ]
    } else {
        &[]
    };
    if blocked.is_empty() {
        return;
    }
    hits.retain(|h| {
        let hay = format!("{} {}", h.source_id, h.section_path)
            .to_lowercase()
            .replace(['_', '-'], " ");
        !blocked.iter().any(|term| hay.contains(term))
    });
}

fn build_clinical_search_query(
    state: &IntakeState,
    triage: &TriageDecision,
    latest_message: &str,
) -> String {
    let mut parts = Vec::new();
    if let Some(sex) = &state.biological_sex {
        parts.push(format!("{} patient", sex));
    }
    if let Some(cc) = &state.chief_complaint {
        parts.push(cc.clone());
    }
    if let Some(assoc) = &state.associated_symptoms {
        let filtered: Vec<&str> = assoc
            .iter()
            .map(|s| s.as_str())
            .filter(|&s| s != "none reported")
            .collect();
        if !filtered.is_empty() {
            parts.push(filtered.join(", "));
        }
    }
    if let Some(hist) = &state.medical_history_and_meds {
        if !is_negative_history(hist) {
            parts.push(hist.clone());
        }
    }
    let latest_trimmed = latest_message.trim();
    if !latest_trimmed.is_empty()
        && state.chief_complaint.as_deref() != Some(latest_trimmed)
        && state.medical_history_and_meds.as_deref() != Some(latest_trimmed)
        && !is_negative_history(latest_trimmed)
        && !is_negative_associated_reply(&latest_trimmed.to_lowercase())
    {
        parts.push(latest_trimmed.to_string());
    }
    if let Some(top_spec) = triage
        .recommended_specialties
        .iter()
        .find(|s| !s.specialty.eq_ignore_ascii_case("Emergency Medicine"))
    {
        parts.push(top_spec.specialty.clone());
        if !top_spec.icd10_hints.is_empty() {
            parts.push(top_spec.icd10_hints.join(" "));
        }
    }
    for r in &state.attached_reports {
        if !r.impression_lines.is_empty() {
            parts.push(r.impression_lines.join("; "));
        }
        if !r.abnormal_labs.is_empty() {
            parts.push(r.abnormal_labs.join("; "));
        }
    }
    parts.join(" | ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ffi::{chunk_text, AegisChunkMode};

    fn temp_dbs() -> (PathBuf, PathBuf, MedicalSessionManager, DoctorDirectory) {
        let id = Uuid::new_v4();
        let sess_p = std::env::temp_dir().join(format!("aegis_sess_{}.db", id));
        let doc_p = std::env::temp_dir().join(format!("aegis_docs_{}.db", id));
        let mgr = MedicalSessionManager::new(sess_p.clone(), "medical_kb".into()).unwrap();
        let docs = DoctorDirectory::new(doc_p.clone(), None, None).unwrap();
        (sess_p, doc_p, mgr, docs)
    }

    #[tokio::test]
    async fn emergency_red_flag_bypasses_intake_and_llm() {
        let (sp, dp, mgr, docs) = temp_dbs();
        let ret = NativeRetriever::new(768, 16, 64).unwrap();
        let emb = LocalEmbedder::from_env(768);

        let snap = mgr.create_session(&StartSessionRequest::default()).unwrap();
        let resp = mgr
            .process_turn(
                &snap.session_id,
                &MedicalTurnRequest {
                    message: "Severe crushing chest tightness spreading to my left arm and shortness of breath".into(),
                    intake_patch: Some(IntakePatch {
                        age: Some(58),
                        biological_sex: Some("male".into()),
                        ..Default::default()
                    }),
                    dataset_id: None,
                    top_k: None,
                    min_dense_score: None,
                    min_sparse_score: None,
                    strictness: None,
                    telehealth_only: None,
                    provider: None,
                },
                &ret,
                &emb,
                &docs,
                &None,
            )
            .await
            .unwrap();

        assert_eq!(resp.status, "EMERGENCY_ESCALATION");
        assert_eq!(resp.urgency, UrgencyLevel::Emergency);
        assert_eq!(resp.llm_calls_used, 0);
        assert!(!resp.matched_doctors.is_empty());

        let _ = std::fs::remove_file(sp);
        let _ = std::fs::remove_file(dp);
    }

    #[tokio::test]
    async fn multi_turn_intake_collects_fields_and_completes_with_verified_evidence() {
        let (sp, dp, mgr, docs) = temp_dbs();
        let ret = NativeRetriever::new(768, 16, 64).unwrap();
        let emb = LocalEmbedder::from_env(768);

        let sample_doc = "Urinary tract infection and acute pyelonephritis commonly cause dysuria (burning urination), flank pain, lower back discomfort, and fever. Prompt clinical evaluation and urine culture guide antibiotic selection.";
        let chunks = chunk_text("StatPearls:UTI", sample_doc, Some(1200), Some(120), AegisChunkMode::Auto).unwrap();
        for ch in &chunks {
            let v = emb.embed(&ch.text);
            ret.upsert("medical_kb", ch, "StatPearls:UTI", &v).unwrap();
        }

        let snap = mgr.create_session(&StartSessionRequest::default()).unwrap();
        // Turn 1: partial intake -> NEEDS_INTAKE with 0 LLM calls
        let t1 = mgr
            .process_turn(
                &snap.session_id,
                &MedicalTurnRequest {
                    message: "Burning urination and lower back ache for 2 days, pain 6/10".into(),
                    intake_patch: None,
                    dataset_id: Some("medical_kb".into()),
                    top_k: Some(3),
                    min_dense_score: Some(0.2),
                    min_sparse_score: Some(0.5),
                    strictness: None,
                    telehealth_only: None,
                    provider: None,
                },
                &ret,
                &emb,
                &docs,
                &None,
            )
            .await
            .unwrap();
        assert_eq!(t1.status, "NEEDS_INTAKE");
        assert_eq!(t1.llm_calls_used, 0);
        assert!(!t1.missing_fields.is_empty());

        // Turn 2: complete remaining mandatory fields
        let t2 = mgr
            .process_turn(
                &snap.session_id,
                &MedicalTurnRequest {
                    message: "mild fever".into(),
                    intake_patch: Some(IntakePatch {
                        age: Some(29),
                        biological_sex: Some("female".into()),
                        associated_symptoms: Some(vec!["mild fever".into()]),
                        medical_history_and_meds: Some("no chronic illness, no drug allergies".into()),
                        ..Default::default()
                    }),
                    dataset_id: Some("medical_kb".into()),
                    top_k: Some(3),
                    min_dense_score: Some(0.2),
                    min_sparse_score: Some(0.5),
                    strictness: None,
                    telehealth_only: Some(true),
                    provider: None,
                },
                &ret,
                &emb,
                &docs,
                &None,
            )
            .await
            .unwrap();
        assert_eq!(t2.status, "EVIDENCE_ONLY_LLM_UNAVAILABLE");
        assert_eq!(t2.progress_pct, 100);
        assert!(t2.missing_fields.is_empty());
        assert!(t2.verified_answer.is_some());
        assert!(t2
            .matched_doctors
            .iter()
            .any(|d| d.specialty == "Nephrology & Urology"));

        let _ = std::fs::remove_file(sp);
        let _ = std::fs::remove_file(dp);
    }

    #[tokio::test]
    async fn owner_scoped_sessions_block_cross_user_access() {
        let (sp, dp, mgr, docs) = temp_dbs();
        let ret = NativeRetriever::new(768, 16, 64).unwrap();
        let emb = LocalEmbedder::from_env(768);

        let snap = mgr
            .create_session_for_owner(&StartSessionRequest::default(), Some("user-a"))
            .unwrap();
        assert!(mgr
            .get_session_for_owner(&snap.session_id, Some("user-a"))
            .unwrap()
            .is_some());
        assert!(mgr
            .get_session_for_owner(&snap.session_id, Some("user-b"))
            .unwrap()
            .is_none());

        let turn_err = mgr
            .process_turn_for_owner(
                &snap.session_id,
                Some("user-b"),
                &MedicalTurnRequest {
                    message: "mild headache".into(),
                    intake_patch: None,
                    dataset_id: None,
                    top_k: None,
                    min_dense_score: None,
                    min_sparse_score: None,
                    strictness: None,
                    telehealth_only: None,
                    provider: None,
                },
                &ret,
                &emb,
                &docs,
                &None,
            )
            .await
            .unwrap_err();
        assert!(matches!(turn_err, IntakeError::SessionNotFound(_)));

        let dummy_report = ExtractedReport {
            filename: "lab.pdf".into(),
            file_kind: crate::ocr::ReportFileKind::Pdf,
            extraction_method: "test".into(),
            extracted_text: "HbA1c: 6.2%".into(),
            char_count: 11,
            highlights: Default::default(),
        };
        let attach_err = mgr
            .attach_report_for_owner(&snap.session_id, &dummy_report, Some("user-b"))
            .unwrap_err();
        assert!(matches!(attach_err, IntakeError::SessionNotFound(_)));

        let _ = std::fs::remove_file(sp);
        let _ = std::fs::remove_file(dp);
    }

    #[tokio::test]
    async fn bare_follow_up_answers_advance_multi_turn_intake() {
        let (sp, dp, mgr, docs) = temp_dbs();
        let ret = NativeRetriever::new(768, 16, 64).unwrap();
        let emb = LocalEmbedder::from_env(768);

        let sample_doc = "Urinary tract infection causes dysuria (burning urination), pelvic discomfort, and fever. Urine culture guides targeted therapy.";
        let chunks = chunk_text("StatPearls:UTI", sample_doc, Some(1200), Some(120), AegisChunkMode::Auto).unwrap();
        for ch in &chunks {
            let v = emb.embed(&ch.text);
            ret.upsert("medical_kb", ch, "StatPearls:UTI", &v).unwrap();
        }

        let snap = mgr.create_session(&StartSessionRequest::default()).unwrap();
        let make_req = |msg: &str| MedicalTurnRequest {
            message: msg.into(),
            intake_patch: None,
            dataset_id: Some("medical_kb".into()),
            top_k: Some(3),
            min_dense_score: Some(0.2),
            min_sparse_score: Some(0.5),
            strictness: None,
            telehealth_only: None,
            provider: None,
        };

        let t1 = mgr.process_turn(&snap.session_id, &make_req("Burning urination for 3 days"), &ret, &emb, &docs, &None).await.unwrap();
        assert_eq!(t1.status, "NEEDS_INTAKE");
        assert_eq!(t1.intake_state.last_prompted_field.as_deref(), Some("age"));

        let t2 = mgr.process_turn(&snap.session_id, &make_req("32"), &ret, &emb, &docs, &None).await.unwrap();
        assert_eq!(t2.intake_state.age, Some(32));
        assert_eq!(t2.intake_state.last_prompted_field.as_deref(), Some("biological_sex"));

        let t3 = mgr.process_turn(&snap.session_id, &make_req("female"), &ret, &emb, &docs, &None).await.unwrap();
        assert_eq!(t3.intake_state.biological_sex.as_deref(), Some("female"));
        assert_eq!(t3.intake_state.last_prompted_field.as_deref(), Some("severity"));

        let t4 = mgr.process_turn(&snap.session_id, &make_req("6"), &ret, &emb, &docs, &None).await.unwrap();
        assert_eq!(t4.intake_state.severity, Some(6));
        assert_eq!(t4.intake_state.last_prompted_field.as_deref(), Some("associated_symptoms"));

        let t5 = mgr.process_turn(&snap.session_id, &make_req("mild fever"), &ret, &emb, &docs, &None).await.unwrap();
        assert_eq!(t5.intake_state.last_prompted_field.as_deref(), Some("medical_history_and_meds"));

        let t6 = mgr.process_turn(&snap.session_id, &make_req("no allergies"), &ret, &emb, &docs, &None).await.unwrap();
        assert_eq!(t6.progress_pct, 100);
        assert!(t6.missing_fields.is_empty());
        assert!(t6.verified_answer.is_some());

        let _ = std::fs::remove_file(sp);
        let _ = std::fs::remove_file(dp);
    }

    #[test]
    fn sex_incongruent_chunks_are_filtered_for_female_patient() {
        let mut female_hits = vec![
            crate::ffi::RetrievedChunk {
                chunk_id: 1,
                dataset_id: "med_kb".into(),
                start_byte: 0,
                end_byte: 10,
                source_id: "MedlinePlus:Enlarged Prostate (BPH)".into(),
                section_path: "Overview".into(),
                text: "Enlarged prostate causes frequent urination in men.".into(),
                dense_score: 0.70,
                sparse_score: 12.0,
                fused_score: 0.8,
            },
            crate::ffi::RetrievedChunk {
                chunk_id: 2,
                dataset_id: "med_kb".into(),
                start_byte: 0,
                end_byte: 10,
                source_id: "MedlinePlus:Urinary_Tract_Infections".into(),
                section_path: "Risk Factors".into(),
                text: "Risk factors include urinary obstruction such as an enlarged prostate or kidney stones.".into(),
                dense_score: 0.65,
                sparse_score: 15.0,
                fused_score: 0.85,
            },
            crate::ffi::RetrievedChunk {
                chunk_id: 3,
                dataset_id: "med_kb".into(),
                start_byte: 0,
                end_byte: 10,
                source_id: "WHO:Urinary_Infection_Pyelonephritis".into(),
                section_path: "Triage".into(),
                text: "Dysuria and flank pain suggest acute pyelonephritis or UTI.".into(),
                dense_score: 0.60,
                sparse_score: 18.0,
                fused_score: 0.9,
            },
        ];
        filter_sex_incongruent_hits(&mut female_hits, Some("female"));
        assert_eq!(female_hits.len(), 2);
        assert_eq!(female_hits[0].source_id, "MedlinePlus:Urinary_Tract_Infections");
        assert_eq!(female_hits[1].source_id, "WHO:Urinary_Infection_Pyelonephritis");

        let mut male_hits = vec![
            crate::ffi::RetrievedChunk {
                chunk_id: 4,
                dataset_id: "med_kb".into(),
                start_byte: 0,
                end_byte: 10,
                source_id: "MedlinePlus:Cervical_Cancer".into(),
                section_path: "Screening".into(),
                text: "Routine Pap and HPV testing screens for cervical cancer.".into(),
                dense_score: 0.60,
                sparse_score: 10.0,
                fused_score: 0.7,
            },
            crate::ffi::RetrievedChunk {
                chunk_id: 5,
                dataset_id: "med_kb".into(),
                start_byte: 0,
                end_byte: 10,
                source_id: "MedlinePlus:Cervical_Spine_Pain".into(),
                section_path: "Evaluation".into(),
                text: "Neck stiffness and radiculopathy can originate from the cervical spine.".into(),
                dense_score: 0.62,
                sparse_score: 12.0,
                fused_score: 0.75,
            },
        ];
        filter_sex_incongruent_hits(&mut male_hits, Some("male"));
        assert_eq!(male_hits.len(), 1);
        assert_eq!(male_hits[0].source_id, "MedlinePlus:Cervical_Spine_Pain");
    }

    #[test]
    fn list_sessions_for_owner_enforces_user_scope() {
        let (sp, dp, mgr, _) = temp_dbs();
        let s1 = mgr
            .create_session_for_owner(
                &StartSessionRequest {
                    initial_message: Some("scalp itching".into()),
                    intake_patch: None,
                },
                Some("user-a"),
            )
            .unwrap();
        let _s2 = mgr
            .create_session_for_owner(
                &StartSessionRequest {
                    initial_message: Some("knee pain".into()),
                    intake_patch: None,
                },
                Some("user-b"),
            )
            .unwrap();

        let list_a = mgr.list_sessions_for_owner(Some("user-a"), 20).unwrap();
        assert_eq!(list_a.len(), 1);
        assert_eq!(list_a[0].session_id, s1.session_id);
        assert_eq!(list_a[0].chief_complaint.as_deref(), Some("scalp itching"));
        assert_eq!(list_a[0].recommended_specialties[0], "Dermatology");

        let _ = std::fs::remove_file(sp);
        let _ = std::fs::remove_file(dp);
    }

    #[tokio::test]
    async fn follow_up_prompt_provides_dermatology_choices_and_chip_parsing() {
        let (sp, dp, mgr, docs) = temp_dbs();
        let ret = NativeRetriever::new(768, 16, 64).unwrap();
        let emb = LocalEmbedder::from_env(768);

        let snap = mgr
            .create_session(&StartSessionRequest {
                intake_patch: Some(IntakePatch {
                    age: Some(28),
                    biological_sex: Some("male".into()),
                    ..Default::default()
                }),
                ..Default::default()
            })
            .unwrap();

        let make_req = |msg: &str| MedicalTurnRequest {
            message: msg.into(),
            intake_patch: None,
            dataset_id: Some("medical_kb".into()),
            top_k: Some(3),
            min_dense_score: Some(0.2),
            min_sparse_score: Some(0.5),
            strictness: None,
            telehealth_only: None,
            provider: None,
        };

        let t1 = mgr.process_turn(&snap.session_id, &make_req("im facing etching in my sculp"), &ret, &emb, &docs, &None).await.unwrap();
        let p1 = t1.follow_up_prompt.as_ref().expect("duration prompt");
        assert_eq!(p1.field, "duration");
        assert!(p1.options.contains(&"2–3 days".to_string()));

        let t2 = mgr.process_turn(&snap.session_id, &make_req("2–3 days"), &ret, &emb, &docs, &None).await.unwrap();
        assert_eq!(t2.intake_state.duration.as_deref(), Some("2-3 days"));
        let p2 = t2.follow_up_prompt.as_ref().expect("severity prompt");
        assert_eq!(p2.field, "severity");

        let t3 = mgr.process_turn(&snap.session_id, &make_req("Moderate (5/10)"), &ret, &emb, &docs, &None).await.unwrap();
        assert_eq!(t3.intake_state.severity, Some(5));
        let p3 = t3.follow_up_prompt.as_ref().expect("associated prompt");
        assert_eq!(p3.field, "associated_symptoms");
        assert_eq!(p3.options.first().map(String::as_str), Some("Flaking or dandruff"));
        assert_eq!(p3.options.last().map(String::as_str), Some("None of these"));

        let t4 = mgr.process_turn(&snap.session_id, &make_req("None of these"), &ret, &emb, &docs, &None).await.unwrap();
        let p4 = t4.follow_up_prompt.as_ref().expect("history prompt");
        assert_eq!(p4.field, "medical_history_and_meds");
        assert_eq!(p4.options.last().map(String::as_str), Some("None / No known conditions"));

        let t5 = mgr.process_turn(&snap.session_id, &make_req("None / No known conditions"), &ret, &emb, &docs, &None).await.unwrap();
        assert_eq!(t5.progress_pct, 100);
        assert!(t5.follow_up_prompt.is_none());

        let _ = std::fs::remove_file(sp);
        let _ = std::fs::remove_file(dp);
    }
}
