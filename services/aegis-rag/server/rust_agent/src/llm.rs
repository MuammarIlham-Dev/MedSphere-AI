use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use thiserror::Error;

static EMBED_COOLDOWN_UNTIL_SECS: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Error)]
pub enum LlmError {
    #[error("HTTP request failed: {0}")]
    Http(String),
    #[error("provider API error ({status}): {body}")]
    Api { status: u16, body: String },
    #[error("unexpected provider response format: {0}")]
    Parse(String),
    #[error("missing API key for provider")]
    MissingKey,
}

impl From<reqwest::Error> for LlmError {
    fn from(err: reqwest::Error) -> Self {
        Self::Http(err.without_url().to_string())
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderKind {
    Gemini,
    OpenAi,
    Anthropic,
    #[serde(alias = "openai_compatible")]
    OpenAiCompatible,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ProviderConfig {
    pub kind: ProviderKind,
    pub api_key: String,
    pub chat_model: String,
    #[serde(default)]
    pub embed_model: Option<String>,
    #[serde(default)]
    pub base_url: Option<String>,
}

#[async_trait]
pub trait LlmProvider: Send + Sync {
    async fn embed(&self, text: &str, expected_dim: usize) -> Result<Vec<f32>, LlmError>;
    async fn generate_strict_json(
        &self,
        system_prompt: &str,
        user_prompt: &str,
    ) -> Result<String, LlmError>;
}

pub struct UniversalProvider {
    client: Client,
    cfg: ProviderConfig,
}

impl UniversalProvider {
    pub fn new(cfg: ProviderConfig) -> Result<Self, LlmError> {
        if cfg.api_key.trim().is_empty() {
            return Err(LlmError::MissingKey);
        }
        Ok(Self {
            client: Client::new(),
            cfg,
        })
    }

    fn normalize_dim(mut vec: Vec<f32>, expected_dim: usize) -> Vec<f32> {
        if vec.len() > expected_dim {
            vec.truncate(expected_dim);
        } else if vec.len() < expected_dim {
            vec.resize(expected_dim, 0.0);
        }
        vec
    }
}

#[async_trait]
impl LlmProvider for UniversalProvider {
    async fn embed(&self, text: &str, expected_dim: usize) -> Result<Vec<f32>, LlmError> {
        match self.cfg.kind {
            ProviderKind::Gemini => {
                let now_secs = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                if now_secs < EMBED_COOLDOWN_UNTIL_SECS.load(Ordering::Relaxed) {
                    return Ok(deterministic_hash_embedding(text, expected_dim));
                }

                let model = self
                    .cfg
                    .embed_model
                    .as_deref()
                    .unwrap_or("gemini-embedding-001");
                let base = self
                    .cfg
                    .base_url
                    .as_deref()
                    .unwrap_or("https://generativelanguage.googleapis.com");
                let url = format!(
                    "{}/v1beta/models/{}:embedContent",
                    base.trim_end_matches('/'),
                    model
                );

                let payload = json!({
                    "model": format!("models/{}", model),
                    "content": { "parts": [{ "text": text }] },
                    "outputDimensionality": expected_dim
                });

                let resp = self
                    .client
                    .post(&url)
                    .header("x-goog-api-key", &self.cfg.api_key)
                    .json(&payload)
                    .send()
                    .await?;
                let status = resp.status().as_u16();
                if !resp.status().is_success() {
                    if status == 429 || status == 503 {
                        EMBED_COOLDOWN_UNTIL_SECS.store(now_secs + 40, Ordering::Relaxed);
                        return Ok(deterministic_hash_embedding(text, expected_dim));
                    }
                    return Err(LlmError::Api {
                        status,
                        body: resp.text().await.unwrap_or_default(),
                    });
                }
                let body: Value = resp.json().await?;
                let values = body["embedding"]["values"]
                    .as_array()
                    .ok_or_else(|| LlmError::Parse("missing embedding.values".into()))?;
                let vec: Vec<f32> = values
                    .iter()
                    .filter_map(|v| v.as_f64().map(|f| f as f32))
                    .collect();
                Ok(Self::normalize_dim(vec, expected_dim))
            }
            ProviderKind::OpenAi | ProviderKind::OpenAiCompatible => {
                let model = self
                    .cfg
                    .embed_model
                    .as_deref()
                    .unwrap_or("text-embedding-3-small");
                let base = self
                    .cfg
                    .base_url
                    .as_deref()
                    .unwrap_or("https://api.openai.com/v1");
                let url = format!("{}/embeddings", base.trim_end_matches('/'));

                let payload = json!({
                    "model": model,
                    "input": text,
                    "dimensions": expected_dim
                });

                let resp = self
                    .client
                    .post(&url)
                    .bearer_auth(&self.cfg.api_key)
                    .json(&payload)
                    .send()
                    .await?;
                let status = resp.status().as_u16();
                if !resp.status().is_success() {
                    return Err(LlmError::Api {
                        status,
                        body: resp.text().await.unwrap_or_default(),
                    });
                }
                let body: Value = resp.json().await?;
                let values = body["data"][0]["embedding"]
                    .as_array()
                    .ok_or_else(|| LlmError::Parse("missing data[0].embedding".into()))?;
                let vec: Vec<f32> = values
                    .iter()
                    .filter_map(|v| v.as_f64().map(|f| f as f32))
                    .collect();
                Ok(Self::normalize_dim(vec, expected_dim))
            }
            ProviderKind::Anthropic => {
                /* Anthropic has no native embedding endpoint; fall back to deterministic
                 * hashed trigram projection when user uses Anthropic without a separate
                 * embedding provider (BM25 still operates at full precision). */
                Ok(deterministic_hash_embedding(text, expected_dim))
            }
        }
    }

    async fn generate_strict_json(
        &self,
        system_prompt: &str,
        user_prompt: &str,
    ) -> Result<String, LlmError> {
        match self.cfg.kind {
            ProviderKind::Gemini => {
                let base = self
                    .cfg
                    .base_url
                    .as_deref()
                    .unwrap_or("https://generativelanguage.googleapis.com");
                let payload = json!({
                    "systemInstruction": { "parts": [{ "text": system_prompt }] },
                    "contents": [{ "role": "user", "parts": [{ "text": user_prompt }] }],
                    "generationConfig": {
                        "temperature": 0.0,
                        "topP": 0.1,
                        "responseMimeType": "application/json"
                    }
                });

                let mut candidates = vec![self.cfg.chat_model.as_str()];
                if self.cfg.chat_model == "gemini-3.8-flash" {
                    candidates.push("gemini-3.5-flash-lite");
                    candidates.push("gemini-3.1-flash-lite");
                } else if self.cfg.chat_model == "gemini-3.5-flash-lite" {
                    candidates.push("gemini-3.1-flash-lite");
                }

                let mut last_err = None;
                let mut body: Option<Value> = None;
                for (idx, model_name) in candidates.iter().enumerate() {
                    let url = format!(
                        "{}/v1beta/models/{}:generateContent",
                        base.trim_end_matches('/'),
                        model_name
                    );
                    let timeout_secs = if idx + 1 < candidates.len() { 12 } else { 45 };
                    let send_res = self
                        .client
                        .post(&url)
                        .header("x-goog-api-key", &self.cfg.api_key)
                        .timeout(std::time::Duration::from_secs(timeout_secs))
                        .json(&payload)
                        .send()
                        .await;
                    match send_res {
                        Ok(resp) => {
                            let status = resp.status().as_u16();
                            if resp.status().is_success() {
                                body = Some(resp.json().await?);
                                break;
                            }
                            let err_body = resp.text().await.unwrap_or_default();
                            last_err = Some(LlmError::Api {
                                status,
                                body: err_body,
                            });
                            if status != 503 && status != 429 {
                                break;
                            }
                        }
                        Err(e) => {
                            last_err = Some(LlmError::from(e));
                        }
                    }
                }
                let body = match body {
                    Some(b) => b,
                    None => return Err(last_err.unwrap()),
                };
                let parts = body["candidates"][0]["content"]["parts"]
                    .as_array()
                    .ok_or_else(|| LlmError::Parse("missing Gemini candidate parts".into()))?;
                parts
                    .iter()
                    .find(|p| !p["thought"].as_bool().unwrap_or(false) && p["text"].is_string())
                    .or_else(|| parts.first())
                    .and_then(|p| p["text"].as_str())
                    .map(|s| s.to_string())
                    .ok_or_else(|| LlmError::Parse("missing Gemini candidate text".into()))
            }
            ProviderKind::OpenAi | ProviderKind::OpenAiCompatible => {
                let base = self
                    .cfg
                    .base_url
                    .as_deref()
                    .unwrap_or("https://api.openai.com/v1");
                let url = format!("{}/chat/completions", base.trim_end_matches('/'));

                let payload = json!({
                    "model": self.cfg.chat_model,
                    "temperature": 0.0,
                    "response_format": { "type": "json_object" },
                    "messages": [
                        { "role": "system", "content": system_prompt },
                        { "role": "user", "content": user_prompt }
                    ]
                });

                let resp = self
                    .client
                    .post(&url)
                    .bearer_auth(&self.cfg.api_key)
                    .json(&payload)
                    .send()
                    .await?;
                let status = resp.status().as_u16();
                if !resp.status().is_success() {
                    return Err(LlmError::Api {
                        status,
                        body: resp.text().await.unwrap_or_default(),
                    });
                }
                let body: Value = resp.json().await?;
                body["choices"][0]["message"]["content"]
                    .as_str()
                    .map(|s| s.to_string())
                    .ok_or_else(|| LlmError::Parse("missing OpenAI choice content".into()))
            }
            ProviderKind::Anthropic => {
                let base = self
                    .cfg
                    .base_url
                    .as_deref()
                    .unwrap_or("https://api.anthropic.com/v1");
                let url = format!("{}/messages", base.trim_end_matches('/'));

                let payload = json!({
                    "model": self.cfg.chat_model,
                    "max_tokens": 1024,
                    "temperature": 0.0,
                    "system": system_prompt,
                    "messages": [
                        { "role": "user", "content": user_prompt }
                    ]
                });

                let resp = self
                    .client
                    .post(&url)
                    .header("x-api-key", &self.cfg.api_key)
                    .header("anthropic-version", "2023-06-01")
                    .json(&payload)
                    .send()
                    .await?;
                let status = resp.status().as_u16();
                if !resp.status().is_success() {
                    return Err(LlmError::Api {
                        status,
                        body: resp.text().await.unwrap_or_default(),
                    });
                }
                let body: Value = resp.json().await?;
                body["content"][0]["text"]
                    .as_str()
                    .map(|s| s.to_string())
                    .ok_or_else(|| LlmError::Parse("missing Anthropic content text".into()))
            }
        }
    }
}

fn fnv_project(vec: &mut [f32], salt: u64, bytes: &[u8], weight: f32) {
    let dim = vec.len();
    if dim == 0 || bytes.is_empty() {
        return;
    }
    let mut h: u64 = 14695981039346656037u64 ^ salt;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(1099511628211);
    }
    let idx = (h as usize) % dim;
    let sign = if (h >> 63) == 0 { 1.0f32 } else { -1.0f32 };
    vec[idx] += sign * weight;
}

fn stem_token(w: &str) -> &str {
    for suf in [
        "ation", "ition", "ment", "ness", "ling", "ting", "ally", "ical", "ing", "ion", "ies",
        "ive", "ers", "ors", "ed", "es", "er", "or", "ly", "al", "s",
    ] {
        if w.len() >= suf.len() + 3 && w.ends_with(suf) {
            return &w[..w.len() - suf.len()];
        }
    }
    w
}

fn is_stop_token(w: &str) -> bool {
    matches!(
        w,
        "a" | "an"
            | "and"
            | "are"
            | "as"
            | "at"
            | "be"
            | "by"
            | "for"
            | "from"
            | "has"
            | "have"
            | "had"
            | "he"
            | "in"
            | "is"
            | "it"
            | "its"
            | "of"
            | "on"
            | "or"
            | "that"
            | "the"
            | "to"
            | "was"
            | "were"
            | "will"
            | "with"
            | "this"
            | "these"
            | "those"
            | "what"
            | "how"
            | "why"
            | "when"
            | "where"
            | "which"
            | "who"
            | "whom"
            | "whose"
            | "does"
            | "do"
            | "did"
            | "can"
            | "could"
            | "would"
            | "should"
            | "tell"
            | "me"
            | "about"
            | "please"
    )
}

fn is_overview_intent_token(w: &str) -> bool {
    matches!(
        w,
        "motive"
            | "motivation"
            | "purpose"
            | "aim"
            | "objective"
            | "objectives"
            | "overview"
            | "introduction"
            | "abstract"
            | "syllabus"
            | "scope"
    )
}

/* Multi-granular local deterministic embedding (word stems + bigrams + intent clusters + char trigrams) */
pub fn deterministic_hash_embedding(text: &str, dim: usize) -> Vec<f32> {
    let mut vec = vec![0.0f32; dim];
    let lower = text.to_lowercase();
    let bytes = lower.as_bytes();
    if bytes.is_empty() || dim == 0 {
        return vec;
    }

    let words: Vec<&str> = lower
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|w| w.len() >= 2 && !is_stop_token(w))
        .collect();

    let mut projected_intent = false;
    for (i, &w) in words.iter().enumerate() {
        fnv_project(&mut vec, 0xA1, w.as_bytes(), 2.5);
        let stem = stem_token(w);
        fnv_project(&mut vec, 0xB2, stem.as_bytes(), 3.2);
        if w.len() >= 5 {
            fnv_project(&mut vec, 0xC3, &w.as_bytes()[..5], 1.6);
        }
        if !projected_intent && (is_overview_intent_token(w) || is_overview_intent_token(stem)) {
            fnv_project(&mut vec, 0xD4, b"__aegis_intent_overview_objective__", 1.2);
            projected_intent = true;
        }
        if i + 1 < words.len() {
            let s1 = stem_token(w);
            let s2 = stem_token(words[i + 1]);
            let bg = format!("{}_{}", s1, s2);
            fnv_project(&mut vec, 0xE5, bg.as_bytes(), 2.0);
        }
    }

    if bytes.len() >= 3 {
        for win in bytes.windows(3) {
            fnv_project(&mut vec, 0, win, 0.30);
        }
    }

    let norm: f32 = vec.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 1e-9 {
        for v in &mut vec {
            *v /= norm;
        }
    }
    vec
}
