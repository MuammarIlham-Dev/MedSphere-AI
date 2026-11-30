use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::ffi::RetrievedChunk;

pub const DEFAULT_ABSTENTION_MESSAGE: &str =
    "I cannot answer this from the provided dataset. No verified supporting evidence was found.";

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StrictnessMode {
    /// Rejects the entire answer if any claim fails verification (hardest guarantee).
    ZeroTolerance,
    /// Drops ungrounded claims and returns only claims that pass all checks.
    DropUngrounded,
}

impl Default for StrictnessMode {
    fn default() -> Self {
        Self::ZeroTolerance
    }
}

#[derive(Debug, Deserialize)]
pub struct RawLlmResponse {
    pub abstained: bool,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub claims: Vec<RawClaim>,
}

#[derive(Debug, Deserialize)]
pub struct RawClaim {
    pub text: String,
    #[serde(default)]
    pub chunk_ids: Vec<u64>,
    #[serde(default)]
    pub verbatim_quote: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct VerifiedCitation {
    pub chunk_id: u64,
    pub source_id: String,
    pub section_path: String,
    pub start_byte: usize,
    pub end_byte: usize,
    pub verbatim_quote: String,
    pub dense_score: f32,
    pub sparse_score: f32,
    pub fused_score: f32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ClaimAudit {
    pub claim_text: String,
    pub passed: bool,
    pub failure_reason: Option<String>,
    pub cited_chunk_ids: Vec<u64>,
    pub lexical_overlap: f32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct VerificationReport {
    pub total_claims: usize,
    pub verified_claims: usize,
    pub rejected_claims: usize,
    pub strictness: StrictnessMode,
    pub claim_audits: Vec<ClaimAudit>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct VerifiedAnswer {
    pub status: String, /* "ANSWERED" | "ABSTAINED" */
    pub abstention_reason: Option<String>,
    pub answer: String,
    #[serde(default)]
    pub formatted_output: String,
    #[serde(default)]
    pub response_format: String,
    pub citations: Vec<VerifiedCitation>,
    pub verification: VerificationReport,
}

pub fn build_strict_system_prompt(agent_persona: Option<&str>) -> String {
    let role = agent_persona.unwrap_or("You are a strict, dataset-bound specialist agent.");
    format!(
        "{role}\n\
        ABSOLUTE ZERO-HALLUCINATION RULES:\n\
        1. Use ONLY facts and equations explicitly stated inside the <CONTEXT> chunks provided by the user.\n\
        2. NEVER use outside knowledge, assumptions, extrapolations, or unstated calculations.\n\
        3. Preserve mathematical and engineering formulas verbatim in LaTeX ($...$ or $$...$$) when present in <CONTEXT>.\n\
        4. If the user asks for the motive, purpose, goal, or objective of a document or assignment, answer by stating the explicit objectives, tasks, problem statements, or analytical scope described in <CONTEXT>. Set \"abstained\": true ONLY if <CONTEXT> contains no relevant evidence at all.\n\
        5. Break your answer into atomic factual claims. Every claim MUST list valid integer chunk_ids from <CONTEXT> and copy an exact verbatim_quote substring from the cited chunk.\n\
        6. Return ONLY valid JSON matching this exact schema:\n\
        {{\n\
          \"abstained\": false,\n\
          \"reason\": null,\n\
          \"claims\": [\n\
            {{\n\
              \"text\": \"Single factual sentence grounded strictly in the context.\",\n\
              \"chunk_ids\": [123456789],\n\
              \"verbatim_quote\": \"exact substring copied from chunk 123456789\"\n\
            }}\n\
          ]\n\
        }}"
    )
}

pub fn build_user_prompt(query: &str, chunks: &[RetrievedChunk]) -> String {
    let mut ctx = String::from("<CONTEXT>\n");
    for c in chunks {
        ctx.push_str(&format!(
            "[CHUNK id={} source=\"{}\" section=\"{}\" bytes={}..{}]\n{}\n[/CHUNK]\n\n",
            c.chunk_id, c.source_id, c.section_path, c.start_byte, c.end_byte, c.text
        ));
    }
    ctx.push_str("</CONTEXT>\n\n");
    ctx.push_str(&format!("USER QUESTION: {}\n", query));
    ctx.push_str("Respond strictly with the JSON schema. Do not include markdown fences.");
    ctx
}

fn normalize_ws(s: &str) -> String {
    let cleaned = s
        .replace(['“', '”'], "\"")
        .replace(['‘', '’'], "'")
        .replace(['–', '—', '−'], "-")
        .replace("ﬁ", "fi")
        .replace("ﬂ", "fl");
    cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn normalize_ws_dehyphen(s: &str) -> String {
    normalize_ws(s).replace(" - ", "-")
}

fn strip_code_fences(raw: &str) -> &str {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("```json") {
        if let Some(inner) = rest.strip_suffix("```") {
            return inner.trim();
        }
    }
    if let Some(rest) = trimmed.strip_prefix("```") {
        if let Some(inner) = rest.strip_suffix("```") {
            return inner.trim();
        }
    }
    trimmed
}

fn extract_numeric_tokens(s: &str) -> Vec<String> {
    let mut nums = Vec::new();
    let mut cur = String::new();
    for ch in s.chars() {
        if ch.is_ascii_digit() || (ch == '.' && !cur.is_empty()) {
            cur.push(ch);
        } else if !cur.is_empty() {
            let trimmed = cur.trim_end_matches('.').to_string();
            if !trimmed.is_empty() {
                nums.push(trimmed);
            }
            cur.clear();
        }
    }
    if !cur.is_empty() {
        let trimmed = cur.trim_end_matches('.').to_string();
        if !trimmed.is_empty() {
            nums.push(trimmed);
        }
    }
    nums
}

fn content_tokens(s: &str) -> HashSet<String> {
    const STOPS: &[&str] = &[
        "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has",
        "had", "not", "but", "can", "will", "into", "your", "their", "they", "them", "been",
        "being", "also", "only", "must", "each", "than", "then", "when", "where", "which",
    ];
    let stop_set: HashSet<&str> = STOPS.iter().copied().collect();
    s.split(|c: char| !c.is_alphanumeric() && c != '-' && c != '_')
        .map(|w| w.to_lowercase())
        .filter(|w| w.len() >= 3 && !stop_set.contains(w.as_str()))
        .collect()
}

pub fn verify_llm_output(
    raw_json: &str,
    retrieved: &[RetrievedChunk],
    strictness: StrictnessMode,
) -> VerifiedAnswer {
    let chunk_map: HashMap<u64, &RetrievedChunk> =
        retrieved.iter().map(|c| (c.chunk_id, c)).collect();

    let cleaned = strip_code_fences(raw_json);
    let parsed: RawLlmResponse = match serde_json::from_str(cleaned) {
        Ok(p) => p,
        Err(err) => {
            return VerifiedAnswer {
                status: "ABSTAINED".into(),
                abstention_reason: Some(format!("SCHEMA_VIOLATION: {}", err)),
                answer: DEFAULT_ABSTENTION_MESSAGE.into(),
                formatted_output: DEFAULT_ABSTENTION_MESSAGE.into(),
                response_format: "plain".into(),
                citations: vec![],
                verification: VerificationReport {
                    total_claims: 0,
                    verified_claims: 0,
                    rejected_claims: 0,
                    strictness,
                    claim_audits: vec![],
                },
            };
        }
    };

    if parsed.abstained || parsed.claims.is_empty() {
        return VerifiedAnswer {
            status: "ABSTAINED".into(),
            abstention_reason: parsed
                .reason
                .or_else(|| Some("MODEL_ABSTAINED_NO_EVIDENCE".into())),
            answer: DEFAULT_ABSTENTION_MESSAGE.into(),
            formatted_output: DEFAULT_ABSTENTION_MESSAGE.into(),
            response_format: "plain".into(),
            citations: vec![],
            verification: VerificationReport {
                total_claims: parsed.claims.len(),
                verified_claims: 0,
                rejected_claims: 0,
                strictness,
                claim_audits: vec![],
            },
        };
    }

    let mut audits = Vec::with_capacity(parsed.claims.len());
    let mut accepted_texts = Vec::new();
    let mut citations = Vec::new();
    let mut seen_citations: HashSet<(u64, String)> = HashSet::new();

    for claim in &parsed.claims {
        if claim.chunk_ids.is_empty() {
            audits.push(ClaimAudit {
                claim_text: claim.text.clone(),
                passed: false,
                failure_reason: Some("MISSING_CHUNK_CITATION".into()),
                cited_chunk_ids: vec![],
                lexical_overlap: 0.0,
            });
            continue;
        }

        let mut cited_chunks = Vec::new();
        let mut missing_id = false;
        for cid in &claim.chunk_ids {
            match chunk_map.get(cid) {
                Some(ch) => cited_chunks.push(*ch),
                None => {
                    missing_id = true;
                    break;
                }
            }
        }
        if missing_id {
            audits.push(ClaimAudit {
                claim_text: claim.text.clone(),
                passed: false,
                failure_reason: Some("FABRICATED_CHUNK_ID".into()),
                cited_chunk_ids: claim.chunk_ids.clone(),
                lexical_overlap: 0.0,
            });
            continue;
        }

        let norm_quote = normalize_ws(&claim.verbatim_quote);
        let dehyph_quote = normalize_ws_dehyphen(&claim.verbatim_quote);
        let quote_matched_chunk = if norm_quote.len() >= 6 {
            cited_chunks
                .iter()
                .find(|ch| {
                    normalize_ws(&ch.text).contains(&norm_quote)
                        || normalize_ws_dehyphen(&ch.text).contains(&dehyph_quote)
                })
                .copied()
        } else {
            None
        };
        if quote_matched_chunk.is_none() {
            audits.push(ClaimAudit {
                claim_text: claim.text.clone(),
                passed: false,
                failure_reason: Some("QUOTE_NOT_FOUND_IN_CITED_CHUNK".into()),
                cited_chunk_ids: claim.chunk_ids.clone(),
                lexical_overlap: 0.0,
            });
            continue;
        }

        let combined_source: String = cited_chunks
            .iter()
            .map(|c| c.text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let section_context: String = cited_chunks
            .iter()
            .map(|c| c.section_path.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let source_nums: HashSet<String> =
            extract_numeric_tokens(&combined_source).into_iter().collect();
        let section_nums: HashSet<String> =
            extract_numeric_tokens(&section_context).into_iter().collect();
        let claim_nums = extract_numeric_tokens(&claim.text);
        let claim_lower = claim.text.to_lowercase();
        if let Some(ungrounded_num) = claim_nums.iter().find(|n| {
            if source_nums.contains(*n) {
                return false;
            }
            if section_nums.contains(*n)
                && (claim_lower.contains(&format!("page {}", n))
                    || claim_lower.contains(&format!("section {}", n)))
            {
                return false;
            }
            true
        }) {
            audits.push(ClaimAudit {
                claim_text: claim.text.clone(),
                passed: false,
                failure_reason: Some(format!("UNGROUNDED_NUMBER: {}", ungrounded_num)),
                cited_chunk_ids: claim.chunk_ids.clone(),
                lexical_overlap: 0.0,
            });
            continue;
        }

        let claim_toks = content_tokens(&claim.text);
        let src_toks = content_tokens(&combined_source);
        let overlap = if claim_toks.is_empty() {
            1.0
        } else {
            let matched = claim_toks.iter().filter(|t| src_toks.contains(*t)).count();
            matched as f32 / claim_toks.len() as f32
        };
        if overlap < 0.45 {
            audits.push(ClaimAudit {
                claim_text: claim.text.clone(),
                passed: false,
                failure_reason: Some(format!("LOW_LEXICAL_ENTAILMENT ({:.2})", overlap)),
                cited_chunk_ids: claim.chunk_ids.clone(),
                lexical_overlap: overlap,
            });
            continue;
        }

        audits.push(ClaimAudit {
            claim_text: claim.text.clone(),
            passed: true,
            failure_reason: None,
            cited_chunk_ids: claim.chunk_ids.clone(),
            lexical_overlap: overlap,
        });
        accepted_texts.push(claim.text.trim().to_string());

        if let Some(ch) = quote_matched_chunk {
            let key = (ch.chunk_id, claim.verbatim_quote.clone());
            if seen_citations.insert(key) {
                citations.push(VerifiedCitation {
                    chunk_id: ch.chunk_id,
                    source_id: ch.source_id.clone(),
                    section_path: ch.section_path.clone(),
                    start_byte: ch.start_byte,
                    end_byte: ch.end_byte,
                    verbatim_quote: claim.verbatim_quote.clone(),
                    dense_score: ch.dense_score,
                    sparse_score: ch.sparse_score,
                    fused_score: ch.fused_score,
                });
            }
        }
    }

    let verified_claims = audits.iter().filter(|a| a.passed).count();
    let rejected_claims = audits.len() - verified_claims;

    let must_abstain = match strictness {
        StrictnessMode::ZeroTolerance => rejected_claims > 0 || verified_claims == 0,
        StrictnessMode::DropUngrounded => verified_claims == 0,
    };

    if must_abstain {
        VerifiedAnswer {
            status: "ABSTAINED".into(),
            abstention_reason: Some(format!(
                "POST_HOC_VERIFICATION_REJECTED ({} of {} claims failed grounding checks)",
                rejected_claims,
                audits.len()
            )),
            answer: DEFAULT_ABSTENTION_MESSAGE.into(),
            formatted_output: DEFAULT_ABSTENTION_MESSAGE.into(),
            response_format: "plain".into(),
            citations: vec![],
            verification: VerificationReport {
                total_claims: audits.len(),
                verified_claims,
                rejected_claims,
                strictness,
                claim_audits: audits,
            },
        }
    } else {
        let joined = accepted_texts.join(" ");
        VerifiedAnswer {
            status: "ANSWERED".into(),
            abstention_reason: None,
            answer: joined.clone(),
            formatted_output: joined,
            response_format: "plain".into(),
            citations,
            verification: VerificationReport {
                total_claims: audits.len(),
                verified_claims,
                rejected_claims,
                strictness,
                claim_audits: audits,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_chunk() -> RetrievedChunk {
        RetrievedChunk {
            chunk_id: 42,
            dense_score: 0.91,
            sparse_score: 4.2,
            fused_score: 0.016,
            start_byte: 0,
            end_byte: 62,
            dataset_id: "docs".into(),
            source_id: "pricing.md".into(),
            section_path: "Enterprise".into(),
            text: "Enterprise plans cost $499 per month with 99.95% SLA uptime.".into(),
        }
    }

    #[test]
    fn accepts_fully_grounded_claim() {
        let raw = r#"{
            "abstained": false,
            "claims": [{
                "text": "Enterprise plans cost $499 per month with 99.95% SLA uptime.",
                "chunk_ids": [42],
                "verbatim_quote": "Enterprise plans cost $499 per month"
            }]
        }"#;
        let out = verify_llm_output(raw, &[sample_chunk()], StrictnessMode::ZeroTolerance);
        assert_eq!(out.status, "ANSWERED");
        assert_eq!(out.citations.len(), 1);
    }

    #[test]
    fn rejects_hallucinated_number_in_zero_tolerance() {
        let raw = r#"{
            "abstained": false,
            "claims": [{
                "text": "Enterprise plans cost $299 per month with 99.95% SLA uptime.",
                "chunk_ids": [42],
                "verbatim_quote": "Enterprise plans cost $499 per month"
            }]
        }"#;
        let out = verify_llm_output(raw, &[sample_chunk()], StrictnessMode::ZeroTolerance);
        assert_eq!(out.status, "ABSTAINED");
    }

    #[test]
    fn rejects_fabricated_chunk_id_and_fake_quote() {
        let raw_id = r#"{"abstained":false,"claims":[{"text":"Enterprise plans cost $499.","chunk_ids":[9999],"verbatim_quote":"Enterprise plans cost $499"}]}"#;
        assert_eq!(verify_llm_output(raw_id, &[sample_chunk()], StrictnessMode::ZeroTolerance).status, "ABSTAINED");

        let raw_q = r#"{"abstained":false,"claims":[{"text":"Enterprise plans cost $499.","chunk_ids":[42],"verbatim_quote":"This quote does not exist in source"}]}"#;
        assert_eq!(verify_llm_output(raw_q, &[sample_chunk()], StrictnessMode::ZeroTolerance).status, "ABSTAINED");
    }

    #[test]
    fn drop_ungrounded_keeps_only_verified_claims() {
        let raw = r#"{
            "abstained": false,
            "claims": [
                {"text": "Enterprise plans cost $499 per month with 99.95% SLA uptime.", "chunk_ids": [42], "verbatim_quote": "Enterprise plans cost $499 per month"},
                {"text": "Free onboarding lasts 90 days.", "chunk_ids": [42], "verbatim_quote": "Enterprise plans cost $499 per month"}
            ]
        }"#;
        let out = verify_llm_output(raw, &[sample_chunk()], StrictnessMode::DropUngrounded);
        assert_eq!(out.status, "ANSWERED");
        assert_eq!(out.verification.verified_claims, 1);
        assert_eq!(out.verification.rejected_claims, 1);
    }

    #[test]
    fn page_number_allowed_in_page_reference_but_rejected_as_hallucinated_metric() {
        let mut ch = sample_chunk();
        ch.source_id = "DSP_Assignment_Roll39.pdf".into();
        ch.section_path = "Page 2".into();

        let ok_page = r#"{
            "abstained": false,
            "claims": [{
                "text": "On Page 2, Enterprise plans cost $499 per month with 99.95% SLA uptime.",
                "chunk_ids": [42],
                "verbatim_quote": "Enterprise plans cost $499 per month"
            }]
        }"#;
        assert_eq!(
            verify_llm_output(ok_page, &[ch.clone()], StrictnessMode::ZeroTolerance).status,
            "ANSWERED"
        );

        let bad_num = r#"{
            "abstained": false,
            "claims": [{
                "text": "Enterprise plans cost $499 per month with 2 free servers and 39 GB RAM.",
                "chunk_ids": [42],
                "verbatim_quote": "Enterprise plans cost $499 per month"
            }]
        }"#;
        assert_eq!(
            verify_llm_output(bad_num, &[ch], StrictnessMode::ZeroTolerance).status,
            "ABSTAINED"
        );
    }
}
