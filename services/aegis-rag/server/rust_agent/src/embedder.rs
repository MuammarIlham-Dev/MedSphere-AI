use std::collections::HashMap;
use std::env;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use candle_core::{DType, Device, Tensor};
use candle_nn::VarBuilder;
use candle_transformers::models::bert::{BertModel, Config as BertConfig};
use rayon::prelude::*;
use tracing::{info, warn};

use crate::llm::deterministic_hash_embedding;

pub struct WordPieceTokenizer {
    vocab: HashMap<String, u32>,
    unk_id: u32,
    cls_id: u32,
    sep_id: u32,
    pad_id: u32,
}

impl WordPieceTokenizer {
    pub fn from_vocab_file(path: &Path) -> Result<Self, String> {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| format!("failed to read vocab.txt at {}: {}", path.display(), e))?;
        Ok(Self::from_vocab_str(&raw))
    }

    pub fn from_vocab_str(raw: &str) -> Self {
        let mut vocab = HashMap::with_capacity(32_000);
        for (idx, line) in raw.lines().enumerate() {
            let tok = line.trim_end_matches(&['\r', '\n'][..]);
            if !tok.is_empty() {
                vocab.insert(tok.to_string(), idx as u32);
            }
        }
        let unk_id = *vocab.get("[UNK]").unwrap_or(&1);
        let cls_id = *vocab.get("[CLS]").unwrap_or(&2);
        let sep_id = *vocab.get("[SEP]").unwrap_or(&3);
        let pad_id = *vocab.get("[PAD]").unwrap_or(&0);
        Self {
            vocab,
            unk_id,
            cls_id,
            sep_id,
            pad_id,
        }
    }

    pub fn pad_id(&self) -> u32 {
        self.pad_id
    }

    fn is_bert_punctuation(ch: char) -> bool {
        let cp = ch as u32;
        if (33..=47).contains(&cp)
            || (58..=64).contains(&cp)
            || (91..=96).contains(&cp)
            || (123..=126).contains(&cp)
        {
            return true;
        }
        !ch.is_alphanumeric() && !ch.is_whitespace() && !ch.is_control()
    }

    fn is_cjk(ch: char) -> bool {
        let cp = ch as u32;
        (0x4E00..=0x9FFF).contains(&cp)
            || (0x3400..=0x4DBF).contains(&cp)
            || (0x20000..=0x2A6DF).contains(&cp)
            || (0x2A700..=0x2B73F).contains(&cp)
            || (0x2B740..=0x2B81F).contains(&cp)
            || (0x2B820..=0x2CEAF).contains(&cp)
            || (0xF900..=0xFAFF).contains(&cp)
            || (0x2F800..=0x2FA1F).contains(&cp)
    }

    fn fold_latin_accent(ch: char) -> char {
        match ch {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => 'a',
            'è' | 'é' | 'ê' | 'ë' => 'e',
            'ì' | 'í' | 'î' | 'ï' => 'i',
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' => 'o',
            'ù' | 'ú' | 'û' | 'ü' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            'ý' | 'ÿ' => 'y',
            _ => ch,
        }
    }

    fn basic_tokenize(text: &str) -> Vec<String> {
        let lower = text.to_lowercase();
        let mut spaced = String::with_capacity(lower.len() + 16);
        for raw_ch in lower.chars() {
            if raw_ch == '\0' || raw_ch == '\u{FFFD}' {
                continue;
            }
            if raw_ch.is_whitespace() || raw_ch.is_control() {
                spaced.push(' ');
                continue;
            }
            let ch = Self::fold_latin_accent(raw_ch);
            if Self::is_cjk(ch) || Self::is_bert_punctuation(ch) {
                spaced.push(' ');
                spaced.push(ch);
                spaced.push(' ');
            } else {
                spaced.push(ch);
            }
        }
        spaced.split_whitespace().map(|s| s.to_string()).collect()
    }

    pub fn encode(&self, text: &str, max_seq_len: usize) -> Vec<u32> {
        let limit = max_seq_len.clamp(8, 512);
        let max_body = limit.saturating_sub(2);
        let mut ids = Vec::with_capacity(max_body.min(128) + 2);
        ids.push(self.cls_id);

        for word in Self::basic_tokenize(text) {
            if word.chars().count() > 100 {
                if ids.len() - 1 >= max_body {
                    break;
                }
                ids.push(self.unk_id);
                continue;
            }

            let mut sub_ids = Vec::new();
            let mut is_bad = false;
            let mut start = 0usize;

            while start < word.len() {
                let mut end = word.len();
                let mut found: Option<u32> = None;

                loop {
                    let sub_slice = &word[start..end];
                    let cand;
                    let key: &str = if start == 0 {
                        sub_slice
                    } else {
                        cand = format!("##{}", sub_slice);
                        &cand
                    };
                    if let Some(&tid) = self.vocab.get(key) {
                        found = Some(tid);
                        break;
                    }
                    if end <= start {
                        break;
                    }
                    if let Some((prev_idx, _)) = word[start..end].char_indices().next_back() {
                        if prev_idx == 0 {
                            break;
                        }
                        end = start + prev_idx;
                    } else {
                        break;
                    }
                }

                match found {
                    Some(tid) => {
                        sub_ids.push(tid);
                        start = end;
                    }
                    None => {
                        is_bad = true;
                        break;
                    }
                }
            }

            if is_bad {
                if ids.len() - 1 >= max_body {
                    break;
                }
                ids.push(self.unk_id);
            } else {
                for tid in sub_ids {
                    if ids.len() - 1 >= max_body {
                        break;
                    }
                    ids.push(tid);
                }
            }
            if ids.len() - 1 >= max_body {
                break;
            }
        }

        ids.push(self.sep_id);
        ids
    }
}

pub struct PubMedBertEmbedder {
    model: BertModel,
    tokenizer: WordPieceTokenizer,
    device: Device,
    max_seq_len: usize,
    hidden_size: usize,
}

impl PubMedBertEmbedder {
    pub fn load_from_dir(model_dir: &Path, max_seq_len: usize) -> Result<Self, String> {
        let config_path = model_dir.join("config.json");
        let vocab_path = model_dir.join("vocab.txt");
        let weights_path = model_dir.join("model.safetensors");

        if !config_path.exists() || !vocab_path.exists() || !weights_path.exists() {
            return Err(format!(
                "missing config.json / vocab.txt / model.safetensors in {}",
                model_dir.display()
            ));
        }

        let cfg_raw = std::fs::read_to_string(&config_path)
            .map_err(|e| format!("failed to read {}: {}", config_path.display(), e))?;
        let config: BertConfig = serde_json::from_str(&cfg_raw)
            .map_err(|e| format!("invalid BertConfig JSON: {}", e))?;

        let tokenizer = WordPieceTokenizer::from_vocab_file(&vocab_path)?;
        let device = Device::Cpu;
        // SAFETY: model.safetensors is a validated local model weight file.
        let vb = unsafe {
            VarBuilder::from_mmaped_safetensors(&[weights_path], DType::F32, &device)
                .map_err(|e| format!("safetensors mmap load failed: {}", e))?
        };
        let model = BertModel::load(vb, &config)
            .map_err(|e| format!("BertModel::load failed: {}", e))?;

        Ok(Self {
            model,
            tokenizer,
            device,
            max_seq_len: max_seq_len.clamp(32, config.max_position_embeddings.min(512)),
            hidden_size: config.hidden_size,
        })
    }

    pub fn embed_one(&self, text: &str) -> Result<Vec<f32>, String> {
        let mut batch = self.embed_batch(&[text])?;
        Ok(batch.pop().unwrap_or_default())
    }

    pub fn embed_batch(&self, texts: &[&str]) -> Result<Vec<Vec<f32>>, String> {
        if texts.is_empty() {
            return Ok(Vec::new());
        }
        let encoded: Vec<Vec<u32>> = if texts.len() >= 4 {
            texts
                .par_iter()
                .map(|t| self.tokenizer.encode(t, self.max_seq_len))
                .collect()
        } else {
            texts
                .iter()
                .map(|t| self.tokenizer.encode(t, self.max_seq_len))
                .collect()
        };
        let max_len = encoded.iter().map(|v| v.len()).max().unwrap_or(2).max(2);
        let batch_size = encoded.len();
        let pad_id = self.tokenizer.pad_id();

        let mut flat_ids = Vec::with_capacity(batch_size * max_len);
        let mut flat_mask = Vec::with_capacity(batch_size * max_len);
        let flat_types = vec![0u32; batch_size * max_len];

        for seq in &encoded {
            for &id in seq {
                flat_ids.push(id);
                flat_mask.push(1u32);
            }
            for _ in seq.len()..max_len {
                flat_ids.push(pad_id);
                flat_mask.push(0u32);
            }
        }

        let input_ids = Tensor::from_vec(flat_ids, (batch_size, max_len), &self.device)
            .map_err(|e| format!("tensor input_ids: {}", e))?;
        let token_type_ids = Tensor::from_vec(flat_types, (batch_size, max_len), &self.device)
            .map_err(|e| format!("tensor token_type_ids: {}", e))?;
        let attention_mask = Tensor::from_vec(flat_mask, (batch_size, max_len), &self.device)
            .map_err(|e| format!("tensor attention_mask: {}", e))?;

        let hidden = self
            .model
            .forward(&input_ids, &token_type_ids, Some(&attention_mask))
            .map_err(|e| format!("BertModel forward: {}", e))?;

        /* Masked mean pooling matching sentence-transformers 1_Pooling/config.json */
        let mask_f32 = attention_mask
            .to_dtype(DType::F32)
            .map_err(|e| format!("mask cast: {}", e))?
            .unsqueeze(2)
            .map_err(|e| format!("mask unsqueeze: {}", e))?;
        let masked_hidden = hidden
            .broadcast_mul(&mask_f32)
            .map_err(|e| format!("broadcast_mul: {}", e))?;
        let summed = masked_hidden
            .sum(1)
            .map_err(|e| format!("sum seq: {}", e))?;
        let counts = mask_f32
            .sum(1)
            .map_err(|e| format!("sum mask: {}", e))?
            .clamp(1e-9f32, f32::MAX)
            .map_err(|e| format!("clamp mask: {}", e))?;
        let pooled = summed
            .broadcast_div(&counts)
            .map_err(|e| format!("mean pool div: {}", e))?;

        let rows = pooled
            .to_vec2::<f32>()
            .map_err(|e| format!("pooled to_vec2: {}", e))?;

        let out = rows
            .into_iter()
            .map(|mut vec| {
                let norm: f32 = vec.iter().map(|x| x * x).sum::<f32>().sqrt();
                if norm > 1e-12 {
                    for v in &mut vec {
                        *v /= norm;
                    }
                }
                vec
            })
            .collect();
        Ok(out)
    }
}

pub enum EmbedBackend {
    PubMedBertCandle(Arc<PubMedBertEmbedder>),
    DeterministicHash,
}

#[derive(Clone)]
pub struct LocalEmbedder {
    backend: Arc<EmbedBackend>,
    expected_dim: usize,
}

impl LocalEmbedder {
    pub fn from_env(expected_dim: usize) -> Self {
        let max_seq_len: usize = env::var("AEGIS_EMBED_MAX_SEQ_LEN")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(256);

        let mut candidate_dirs: Vec<PathBuf> = Vec::new();
        if let Ok(explicit) = env::var("AEGIS_EMBED_MODEL_DIR") {
            let trimmed = explicit.trim();
            if !trimmed.is_empty() {
                candidate_dirs.push(PathBuf::from(trimmed));
            }
        }
        candidate_dirs.push(PathBuf::from("./models/pubmedbert-base-embeddings"));
        candidate_dirs.push(PathBuf::from("../../models/pubmedbert-base-embeddings"));

        if expected_dim == 768 {
            for dir in &candidate_dirs {
                if dir.join("model.safetensors").exists() && dir.join("vocab.txt").exists() {
                    match PubMedBertEmbedder::load_from_dir(dir, max_seq_len) {
                        Ok(embedder) => {
                            if embedder.hidden_size == expected_dim {
                                info!(
                                    "Loaded in-process PubMedBERT Candle embedder from {} (dim={}, max_seq={})",
                                    dir.display(),
                                    embedder.hidden_size,
                                    embedder.max_seq_len
                                );
                                return Self {
                                    backend: Arc::new(EmbedBackend::PubMedBertCandle(Arc::new(
                                        embedder,
                                    ))),
                                    expected_dim,
                                };
                            }
                        }
                        Err(e) => {
                            warn!(
                                "Failed loading PubMedBERT from {}: {} (falling back)",
                                dir.display(),
                                e
                            );
                        }
                    }
                }
            }
        }

        info!(
            "Using deterministic-hash-{} local embedder (set AEGIS_EMBED_MODEL_DIR for neural PubMedBERT)",
            expected_dim
        );
        Self {
            backend: Arc::new(EmbedBackend::DeterministicHash),
            expected_dim,
        }
    }

    pub fn backend_name(&self) -> &'static str {
        match *self.backend {
            EmbedBackend::PubMedBertCandle(_) => "pubmedbert-candle-768",
            EmbedBackend::DeterministicHash => "deterministic-hash-768",
        }
    }

    pub fn embed(&self, text: &str) -> Vec<f32> {
        match &*self.backend {
            EmbedBackend::PubMedBertCandle(m) => m
                .embed_one(text)
                .unwrap_or_else(|_| deterministic_hash_embedding(text, self.expected_dim)),
            EmbedBackend::DeterministicHash => deterministic_hash_embedding(text, self.expected_dim),
        }
    }

    pub fn embed_batch(&self, texts: &[&str]) -> Vec<Vec<f32>> {
        match &*self.backend {
            EmbedBackend::PubMedBertCandle(m) => {
                let mut out = Vec::with_capacity(texts.len());
                for chunk in texts.chunks(16) {
                    match m.embed_batch(chunk) {
                        Ok(vecs) => out.extend(vecs),
                        Err(_) => {
                            for t in chunk {
                                out.push(deterministic_hash_embedding(t, self.expected_dim));
                            }
                        }
                    }
                }
                out
            }
            EmbedBackend::DeterministicHash => texts
                .iter()
                .map(|t| deterministic_hash_embedding(t, self.expected_dim))
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wordpiece_tokenizes_medical_terms_and_subwords() {
        let vocab = "[PAD]\n[UNK]\n[CLS]\n[SEP]\n[MASK]\nacute\nmyo\n##card\n##ial\ninfarct\n##ion\n-\n19\n";
        let tok = WordPieceTokenizer::from_vocab_str(vocab);
        let ids = tok.encode("Acute Myocardial Infarction!", 32);
        // [CLS]=2, acute=5, myo=6, ##card=7, ##ial=8, infarct=9, ##ion=10, '!'=[UNK]=1, [SEP]=3
        assert_eq!(ids, vec![2, 5, 6, 7, 8, 9, 10, 1, 3]);
    }

    #[test]
    fn candle_pubmedbert_loads_and_ranks_medical_semantics_if_present() {
        let dir = Path::new("../../models/pubmedbert-base-embeddings");
        if !dir.join("model.safetensors").exists() {
            return;
        }
        let emb = PubMedBertEmbedder::load_from_dir(dir, 128).expect("should load PubMedBERT");
        let vecs = emb
            .embed_batch(&[
                "I have tightness in my chest spreading to my left arm and I feel short of breath",
                "Patients with acute coronary syndrome or angina typically present with substernal chest pain or pressure that radiates to the left arm, jaw, or neck, often with dyspnea and diaphoresis.",
                "Mix flour, sugar, mashed bananas, butter, and chocolate chips in a bowl and bake at 350 degrees for 25 minutes.",
            ])
            .expect("should embed batch");
        assert_eq!(vecs.len(), 3);
        assert_eq!(vecs[0].len(), 768);
        let norm0: f32 = vecs[0].iter().map(|x| x * x).sum::<f32>().sqrt();
        assert!((norm0 - 1.0).abs() < 1e-4, "expected unit norm, got {}", norm0);
        let dot_med: f32 = vecs[0].iter().zip(&vecs[1]).map(|(a, b)| a * b).sum();
        let dot_off: f32 = vecs[0].iter().zip(&vecs[2]).map(|(a, b)| a * b).sum();
        assert!(
            dot_med > dot_off + 0.20,
            "expected medical similarity ({}) >> recipe similarity ({})",
            dot_med,
            dot_off
        );
    }
}
