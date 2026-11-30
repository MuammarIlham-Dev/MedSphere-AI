use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use base64::Engine as _;
use lopdf::{content::Content, Dictionary, Document, Object, ObjectId};
use rusqlite::{types::ValueRef, Connection, OpenFlags};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ConnectorError {
    #[error("base64 decode error: {0}")]
    Base64(#[from] base64::DecodeError),
    #[error("PDF parse/extraction error: {0}")]
    Pdf(String),
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("invalid identifier: {0}")]
    InvalidIdentifier(String),
}

#[derive(Debug, Clone)]
pub struct ExtractedPdf {
    pub page_count: usize,
    /// Pages joined by '\f' (form-feed) so C17 AEGIS_CHUNK_PDF_PAGES preserves exact Page N labels.
    pub form_feed_text: String,
}

#[derive(Debug, Clone)]
pub struct ExtractedTable {
    pub table_name: String,
    pub row_count: usize,
    /// Deterministic line-delimited records safe for C17 AEGIS_CHUNK_RECORD.
    pub record_lines: String,
}

/// Extract UTF-8 text page-by-page from raw PDF bytes using lopdf.
pub fn extract_pdf_from_bytes(bytes: &[u8]) -> Result<ExtractedPdf, ConnectorError> {
    let doc = Document::load_mem(bytes).map_err(|e| ConnectorError::Pdf(e.to_string()))?;
    extract_pdf_doc(&doc)
}

/// Extract UTF-8 text page-by-page from a base64-encoded PDF payload.
pub fn extract_pdf_from_base64(b64: &str) -> Result<ExtractedPdf, ConnectorError> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim())?;
    extract_pdf_from_bytes(&bytes)
}

pub fn clean_pdf_page_text(raw: &str) -> String {
    let norm = raw
        .replace('\0', "")
        .replace("ﬁ", "fi")
        .replace("ﬂ", "fl")
        .replace("ﬀ", "ff")
        .replace("ﬃ", "ffi")
        .replace("ﬄ", "ffl");

    /* Collapse whitespace around hyphens ONLY when the span crosses a line break (\n or \r)
     * so line-wrapped words ("31 \n-\n tap" -> "31-tap") are rejoined without altering
     * horizontal math subtraction ("N - 1") or spaced dashes. */
    let chars: Vec<char> = norm.chars().collect();
    let mut dehyph = String::with_capacity(norm.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_alphanumeric() {
            dehyph.push(chars[i]);
            let mut j = i + 1;
            let mut has_newline = false;
            while j < chars.len() && chars[j].is_whitespace() {
                if chars[j] == '\n' || chars[j] == '\r' {
                    has_newline = true;
                }
                j += 1;
            }
            if j < chars.len() && chars[j] == '-' {
                let mut k = j + 1;
                while k < chars.len() && chars[k].is_whitespace() {
                    if chars[k] == '\n' || chars[k] == '\r' {
                        has_newline = true;
                    }
                    k += 1;
                }
                if has_newline && k < chars.len() && chars[k].is_alphanumeric() {
                    dehyph.push('-');
                    i = k;
                    continue;
                }
            }
        } else {
            dehyph.push(chars[i]);
        }
        i += 1;
    }

    /* Collapse horizontal whitespace runs while preserving single/double newlines */
    let mut out = String::with_capacity(dehyph.len());
    for line in dehyph.lines() {
        let trimmed_line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if !trimmed_line.is_empty() {
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(&trimmed_line);
        }
    }
    out
}

pub fn resolve_sandboxed_data_path(raw_path: &str) -> Result<PathBuf, ConnectorError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(ConnectorError::InvalidIdentifier("empty file path".into()));
    }
    let p = Path::new(trimmed);
    for comp in p.components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(ConnectorError::InvalidIdentifier(
                    "path must be a relative path confined inside ./data".into(),
                ));
            }
        }
    }
    let data_root = Path::new("./data");
    std::fs::create_dir_all(data_root)?;
    let canonical_base = std::fs::canonicalize(data_root)?;
    let candidate = canonical_base.join(p);
    if !candidate.exists() {
        return Err(ConnectorError::Io(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            format!("file not found inside ./data sandbox: {}", trimmed),
        )));
    }
    let resolved = std::fs::canonicalize(&candidate)?;
    if !resolved.starts_with(&canonical_base) {
        return Err(ConnectorError::InvalidIdentifier(
            "resolved path escapes ./data sandbox".into(),
        ));
    }
    Ok(resolved)
}

/// Extract UTF-8 text page-by-page from a local PDF file path confined to `./data`.
pub fn extract_pdf_from_path(path: &str) -> Result<ExtractedPdf, ConnectorError> {
    let safe_path = resolve_sandboxed_data_path(path)?;
    let doc = Document::load(safe_path).map_err(|e| ConnectorError::Pdf(e.to_string()))?;
    extract_pdf_doc(&doc)
}

const MAX_BFRANGE_SPAN: u32 = 4096;
const MAX_CMAP_ENTRIES: usize = 65_536;
const MAX_XOBJECT_DEPTH: usize = 16;

#[derive(Debug, Clone, Default)]
struct FontDecoder {
    two_byte: bool,
    to_unicode: HashMap<u16, String>,
    diff_map: HashMap<u8, String>,
}

impl FontDecoder {
    fn from_dict(font: &Dictionary, doc: &Document) -> Self {
        let mut decoder = Self::default();

        let is_type0 = font
            .get(b"Subtype")
            .and_then(Object::as_name_str)
            .ok()
            == Some("Type0");
        let mut encoding_is_identity = false;

        if let Ok(enc_obj) = font.get_deref(b"Encoding", doc) {
            match enc_obj {
                Object::Name(name_bytes) => {
                    let enc_name = String::from_utf8_lossy(name_bytes);
                    if enc_name == "Identity-H" || enc_name == "Identity-V" {
                        encoding_is_identity = true;
                    }
                }
                Object::Dictionary(enc_dict) => {
                    if let Ok(base_name) = enc_dict
                        .get(b"BaseEncoding")
                        .and_then(Object::as_name_str)
                    {
                        if base_name == "Identity-H" || base_name == "Identity-V" {
                            encoding_is_identity = true;
                        }
                    }
                    if let Ok(Object::Array(diffs)) = enc_dict.get_deref(b"Differences", doc) {
                        let mut code: i64 = 0;
                        for item in diffs {
                            match item {
                                Object::Integer(n) => code = *n,
                                Object::Name(gbytes) => {
                                    if (0..=255).contains(&code) {
                                        let gname = String::from_utf8_lossy(gbytes);
                                        if let Some(mapped) = glyph_name_to_str(&gname) {
                                            decoder.diff_map.insert(code as u8, mapped);
                                        }
                                    }
                                    code += 1;
                                }
                                _ => {}
                            }
                        }
                    }
                }
                _ => {}
            }
        }

        let mut has_one_byte_cs = false;
        let mut has_two_byte_cs = false;
        if let Ok(Object::Stream(stream)) = font.get_deref(b"ToUnicode", doc) {
            if let Ok(plain) = stream.get_plain_content() {
                let (cs1, cs2) = parse_tounicode_cmap(&plain, &mut decoder.to_unicode);
                has_one_byte_cs = cs1;
                has_two_byte_cs = cs2;
            }
        }

        if has_one_byte_cs && !has_two_byte_cs {
            decoder.two_byte = false;
        } else if has_two_byte_cs || encoding_is_identity || is_type0 {
            decoder.two_byte = true;
        }

        decoder
    }

    fn decode(&self, bytes: &[u8]) -> String {
        let mut out = String::with_capacity(bytes.len());
        if self.two_byte {
            for pair in bytes.chunks_exact(2) {
                let code = ((pair[0] as u16) << 8) | (pair[1] as u16);
                if let Some(mapped) = self.to_unicode.get(&code) {
                    out.push_str(mapped);
                } else if (0x20..=0x7E).contains(&code) {
                    out.push(char::from(code as u8));
                }
            }
        } else {
            for &b in bytes {
                if let Some(mapped) = self.to_unicode.get(&(b as u16)) {
                    out.push_str(mapped);
                } else if let Some(mapped) = self.diff_map.get(&b) {
                    out.push_str(mapped);
                } else if let Some(ch) = win1252_byte_to_char(b) {
                    out.push(ch);
                }
            }
        }
        out
    }
}

fn win1252_byte_to_char(b: u8) -> Option<char> {
    match b {
        0x09 => Some('\t'),
        0x20..=0x7E => Some(char::from(b)),
        0x80 => Some('\u{20AC}'),
        0x82 => Some('\u{201A}'),
        0x83 => Some('\u{0192}'),
        0x84 => Some('\u{201E}'),
        0x85 => Some('\u{2026}'),
        0x86 => Some('\u{2020}'),
        0x87 => Some('\u{2021}'),
        0x88 => Some('\u{02C6}'),
        0x89 => Some('\u{2030}'),
        0x8A => Some('\u{0160}'),
        0x8B => Some('\u{2039}'),
        0x8C => Some('\u{0152}'),
        0x8E => Some('\u{017D}'),
        0x91 => Some('\u{2018}'),
        0x92 => Some('\u{2019}'),
        0x93 => Some('\u{201C}'),
        0x94 => Some('\u{201D}'),
        0x95 => Some('\u{2022}'),
        0x96 => Some('\u{2013}'),
        0x97 => Some('\u{2014}'),
        0x98 => Some('\u{02DC}'),
        0x99 => Some('\u{2122}'),
        0x9A => Some('\u{0161}'),
        0x9B => Some('\u{203A}'),
        0x9C => Some('\u{0153}'),
        0x9E => Some('\u{017E}'),
        0x9F => Some('\u{0178}'),
        0xA0..=0xFF => Some(char::from(b)),
        _ => None,
    }
}

fn glyph_name_to_str(name: &str) -> Option<String> {
    let known = match name {
        "fi" | "f_i" => Some("fi"),
        "fl" | "f_l" => Some("fl"),
        "ff" | "f_f" => Some("ff"),
        "ffi" | "f_f_i" => Some("ffi"),
        "ffl" | "f_f_l" => Some("ffl"),
        "endash" | "emdash" | "hyphen" | "minus" => Some("-"),
        "quotesingle" | "quoteright" | "quoteleft" => Some("'"),
        "quotedblleft" | "quotedblright" | "quotedbl" => Some("\""),
        "bullet" => Some("•"),
        "lessequal" => Some("≤"),
        "greaterequal" => Some("≥"),
        "plusminus" => Some("±"),
        "multiply" => Some("×"),
        "divide" => Some("÷"),
        "degree" => Some("°"),
        "mu" | "micro" => Some("μ"),
        "alpha" => Some("α"),
        "beta" => Some("β"),
        "gamma" => Some("γ"),
        "delta" => Some("δ"),
        "space" | "nbspace" => Some(" "),
        "period" => Some("."),
        "comma" => Some(","),
        "colon" => Some(":"),
        "semicolon" => Some(";"),
        "slash" => Some("/"),
        "parenleft" => Some("("),
        "parenright" => Some(")"),
        "bracketleft" => Some("["),
        "bracketright" => Some("]"),
        "percent" => Some("%"),
        "plus" => Some("+"),
        "equal" => Some("="),
        "less" => Some("<"),
        "greater" => Some(">"),
        "zero" => Some("0"),
        "one" => Some("1"),
        "two" => Some("2"),
        "three" => Some("3"),
        "four" => Some("4"),
        "five" => Some("5"),
        "six" => Some("6"),
        "seven" => Some("7"),
        "eight" => Some("8"),
        "nine" => Some("9"),
        _ => None,
    };
    if let Some(s) = known {
        return Some(s.to_string());
    }
    if let Some(hex) = name.strip_prefix("uni") {
        if hex.len() == 4 {
            if let Ok(code) = u32::from_str_radix(hex, 16) {
                if let Some(ch) = char::from_u32(code) {
                    return Some(ch.to_string());
                }
            }
        }
    }
    if let Some(base) = name.strip_suffix(".sc") {
        if base.len() == 1 && base.is_ascii() {
            return Some(base.to_string());
        }
    }
    if name.len() == 1 && name.chars().all(|c| c.is_ascii_graphic()) {
        return Some(name.to_string());
    }
    None
}

enum CMapToken {
    Hex(String),
    LBracket,
    RBracket,
    Word(String),
}

fn tokenize_cmap(bytes: &[u8]) -> Vec<CMapToken> {
    let mut tokens = Vec::new();
    let len = bytes.len();
    let mut i = 0;
    while i < len {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if b == b'%' {
            while i < len && bytes[i] != b'\n' && bytes[i] != b'\r' {
                i += 1;
            }
            continue;
        }
        if b == b'[' {
            tokens.push(CMapToken::LBracket);
            i += 1;
            continue;
        }
        if b == b']' {
            tokens.push(CMapToken::RBracket);
            i += 1;
            continue;
        }
        if b == b'<' {
            if i + 1 < len && bytes[i + 1] == b'<' {
                i += 2;
                continue;
            }
            i += 1;
            let mut hex = String::new();
            while i < len && bytes[i] != b'>' {
                if bytes[i].is_ascii_hexdigit() {
                    hex.push(char::from(bytes[i]));
                }
                i += 1;
            }
            if i < len && bytes[i] == b'>' {
                i += 1;
            }
            if !hex.is_empty() {
                tokens.push(CMapToken::Hex(hex));
            }
            continue;
        }
        if b == b'>' {
            i += 1;
            continue;
        }
        let start = i;
        while i < len
            && !bytes[i].is_ascii_whitespace()
            && !matches!(bytes[i], b'<' | b'>' | b'[' | b']' | b'%')
        {
            i += 1;
        }
        let word = String::from_utf8_lossy(&bytes[start..i]).to_string();
        if !word.is_empty() {
            tokens.push(CMapToken::Word(word));
        }
    }
    tokens
}

fn parse_cmap_dst_units(hex: &str) -> Vec<u16> {
    if hex.is_empty() {
        return Vec::new();
    }
    if hex.len() <= 2 {
        return u16::from_str_radix(hex, 16).map(|v| vec![v]).unwrap_or_default();
    }
    let mut units = Vec::with_capacity(hex.len() / 4 + 1);
    let bytes = hex.as_bytes();
    for chunk in bytes.chunks_exact(4) {
        if let Ok(s) = std::str::from_utf8(chunk) {
            if let Ok(v) = u16::from_str_radix(s, 16) {
                units.push(v);
            }
        }
    }
    units
}

fn units_to_string(units: &[u16]) -> Option<String> {
    if units.is_empty() {
        return None;
    }
    let s: String = std::char::decode_utf16(units.iter().copied())
        .filter_map(|r| r.ok())
        .filter(|&c| c != '\0')
        .collect();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

fn parse_tounicode_cmap(bytes: &[u8], map: &mut HashMap<u16, String>) -> (bool, bool) {
    #[derive(Copy, Clone, Eq, PartialEq)]
    enum Section {
        None,
        Codespace,
        BfChar,
        BfRange,
    }

    let tokens = tokenize_cmap(bytes);
    let mut section = Section::None;
    let mut has_one_byte_cs = false;
    let mut has_two_byte_cs = false;
    let mut i = 0;

    while i < tokens.len() {
        if let CMapToken::Word(w) = &tokens[i] {
            section = match w.as_str() {
                "begincodespacerange" => Section::Codespace,
                "beginbfchar" => Section::BfChar,
                "beginbfrange" => Section::BfRange,
                "endcodespacerange" | "endbfchar" | "endbfrange" => Section::None,
                _ => section,
            };
            i += 1;
            continue;
        }

        match section {
            Section::None => {
                i += 1;
            }
            Section::Codespace => {
                if i + 1 < tokens.len() {
                    if let (CMapToken::Hex(lo), CMapToken::Hex(hi)) =
                        (&tokens[i], &tokens[i + 1])
                    {
                        if lo.len() <= 2 && hi.len() <= 2 {
                            has_one_byte_cs = true;
                        } else {
                            has_two_byte_cs = true;
                        }
                        i += 2;
                        continue;
                    }
                }
                i += 1;
            }
            Section::BfChar => {
                if i + 1 < tokens.len() {
                    if let (CMapToken::Hex(src), CMapToken::Hex(dst)) =
                        (&tokens[i], &tokens[i + 1])
                    {
                        if let Ok(code) = u16::from_str_radix(src, 16) {
                            let units = parse_cmap_dst_units(dst);
                            if let Some(s) = units_to_string(&units) {
                                if map.len() < MAX_CMAP_ENTRIES {
                                    map.insert(code, s);
                                }
                            }
                        }
                        i += 2;
                        continue;
                    }
                }
                i += 1;
            }
            Section::BfRange => {
                if i + 2 < tokens.len() {
                    if let (CMapToken::Hex(start_hex), CMapToken::Hex(end_hex)) =
                        (&tokens[i], &tokens[i + 1])
                    {
                        let Ok(start) = u32::from_str_radix(start_hex, 16) else {
                            i += 1;
                            continue;
                        };
                        let Ok(end) = u32::from_str_radix(end_hex, 16) else {
                            i += 1;
                            continue;
                        };
                        match &tokens[i + 2] {
                            CMapToken::LBracket => {
                                let mut cur = start;
                                let mut j = i + 3;
                                while j < tokens.len() {
                                    match &tokens[j] {
                                        CMapToken::RBracket => {
                                            j += 1;
                                            break;
                                        }
                                        CMapToken::Hex(dst) => {
                                            if cur <= end
                                                && (cur - start) <= MAX_BFRANGE_SPAN
                                                && cur <= u16::MAX as u32
                                                && map.len() < MAX_CMAP_ENTRIES
                                            {
                                                let units = parse_cmap_dst_units(dst);
                                                if let Some(s) = units_to_string(&units) {
                                                    map.insert(cur as u16, s);
                                                }
                                            }
                                            cur = cur.saturating_add(1);
                                            j += 1;
                                        }
                                        _ => {
                                            j += 1;
                                        }
                                    }
                                }
                                i = j;
                                continue;
                            }
                            CMapToken::Hex(dst_start) => {
                                let mut units = parse_cmap_dst_units(dst_start);
                                if !units.is_empty() && end >= start {
                                    let span = (end - start).min(MAX_BFRANGE_SPAN);
                                    for off in 0..=span {
                                        let code = start + off;
                                        if code > u16::MAX as u32 || map.len() >= MAX_CMAP_ENTRIES
                                        {
                                            break;
                                        }
                                        if let Some(s) = units_to_string(&units) {
                                            map.insert(code as u16, s);
                                        }
                                        if let Some(last) = units.last_mut() {
                                            *last = last.wrapping_add(1);
                                        }
                                    }
                                }
                                i += 3;
                                continue;
                            }
                            _ => {}
                        }
                    }
                }
                i += 1;
            }
        }
    }

    (has_one_byte_cs, has_two_byte_cs)
}

fn lookup_resource<'a>(
    res_dicts: &[&'a Dictionary],
    doc: &'a Document,
    category: &[u8],
    name: &[u8],
) -> Option<(Option<ObjectId>, &'a Object)> {
    for &res in res_dicts.iter().rev() {
        let Ok(cat_obj) = res.get_deref(category, doc) else {
            continue;
        };
        let Ok(cat_dict) = cat_obj.as_dict() else {
            continue;
        };
        if let Ok(entry) = cat_dict.get(name) {
            if let Ok(derefed) = doc.dereference(entry) {
                return Some(derefed);
            }
        }
    }
    None
}

fn resolve_font_decoder(
    res_dicts: &[&Dictionary],
    doc: &Document,
    font_name: &[u8],
    font_cache: &mut HashMap<ObjectId, Arc<FontDecoder>>,
    default_font: &Arc<FontDecoder>,
) -> Arc<FontDecoder> {
    let Some((opt_id, font_obj)) = lookup_resource(res_dicts, doc, b"Font", font_name) else {
        return Arc::clone(default_font);
    };
    if let Some(fid) = opt_id {
        if let Some(cached) = font_cache.get(&fid) {
            return Arc::clone(cached);
        }
    }
    let Ok(font_dict) = font_obj.as_dict() else {
        return Arc::clone(default_font);
    };
    let built = Arc::new(FontDecoder::from_dict(font_dict, doc));
    if let Some(fid) = opt_id {
        font_cache.insert(fid, Arc::clone(&built));
    }
    built
}

fn pdf_num(obj: &Object) -> Option<f64> {
    match *obj {
        Object::Integer(i) => Some(i as f64),
        Object::Real(r) => Some(r as f64),
        _ => None,
    }
}

fn push_space(out: &mut String) {
    if !out.is_empty() && !out.ends_with(' ') && !out.ends_with('\n') {
        out.push(' ');
    }
}

fn push_newline(out: &mut String) {
    if !out.is_empty() && !out.ends_with('\n') {
        out.push('\n');
    }
}

fn extract_content_ops<'a>(
    doc: &'a Document,
    content_bytes: &[u8],
    res_dicts: &mut Vec<&'a Dictionary>,
    font_cache: &mut HashMap<ObjectId, Arc<FontDecoder>>,
    default_font: &Arc<FontDecoder>,
    visited_xobjs: &mut HashSet<ObjectId>,
    depth: usize,
    out: &mut String,
) {
    let Ok(content) = Content::decode(content_bytes) else {
        return;
    };
    let mut current_font = Arc::clone(default_font);
    let mut last_tm_y: Option<f64> = None;

    for op in &content.operations {
        match op.operator.as_ref() {
            "Tf" => {
                if let Some(Ok(fname)) = op.operands.first().map(Object::as_name) {
                    current_font =
                        resolve_font_decoder(res_dicts, doc, fname, font_cache, default_font);
                }
            }
            "Tj" => {
                if let Some(Object::String(bytes, _)) = op.operands.first() {
                    out.push_str(&current_font.decode(bytes));
                }
            }
            "TJ" => {
                if let Some(Object::Array(arr)) = op.operands.first() {
                    for item in arr {
                        match item {
                            Object::String(bytes, _) => {
                                out.push_str(&current_font.decode(bytes));
                            }
                            Object::Integer(i) if *i < -120 => push_space(out),
                            Object::Real(r) if *r < -120.0 => push_space(out),
                            _ => {}
                        }
                    }
                }
            }
            "'" => {
                push_newline(out);
                if let Some(Object::String(bytes, _)) = op.operands.first() {
                    out.push_str(&current_font.decode(bytes));
                }
            }
            "\"" => {
                push_newline(out);
                if let Some(Object::String(bytes, _)) = op.operands.get(2) {
                    out.push_str(&current_font.decode(bytes));
                }
            }
            "T*" => {
                push_newline(out);
            }
            "Td" | "TD" => {
                if op.operands.len() >= 2 {
                    let tx = pdf_num(&op.operands[0]).unwrap_or(0.0);
                    let ty = pdf_num(&op.operands[1]).unwrap_or(0.0);
                    if ty.abs() > 0.5 {
                        push_newline(out);
                    } else if tx.abs() > 2.0 {
                        push_space(out);
                    }
                }
            }
            "Tm" => {
                if op.operands.len() >= 6 {
                    if let Some(ty) = pdf_num(&op.operands[5]) {
                        if let Some(prev_y) = last_tm_y {
                            if (ty - prev_y).abs() > 1.0 {
                                push_newline(out);
                            } else {
                                push_space(out);
                            }
                        }
                        last_tm_y = Some(ty);
                    }
                }
            }
            "ET" => {
                push_newline(out);
                last_tm_y = None;
            }
            "Do" if depth < MAX_XOBJECT_DEPTH => {
                let Some(Ok(xname)) = op.operands.first().map(Object::as_name) else {
                    continue;
                };
                let Some((opt_id, xobj)) = lookup_resource(res_dicts, doc, b"XObject", xname) else {
                    continue;
                };
                let Ok(stream) = xobj.as_stream() else {
                    continue;
                };
                if stream.dict.get(b"Subtype").and_then(Object::as_name_str).ok() != Some("Form") {
                    continue;
                }
                if let Some(oid) = opt_id {
                    if !visited_xobjs.insert(oid) {
                        continue;
                    }
                }
                if let Ok(sub_bytes) = stream.get_plain_content() {
                    let pushed_res = match stream
                        .dict
                        .get_deref(b"Resources", doc)
                        .ok()
                        .and_then(|o| o.as_dict().ok())
                    {
                        Some(form_res) => {
                            res_dicts.push(form_res);
                            true
                        }
                        None => false,
                    };
                    let before_len = out.len();
                    extract_content_ops(
                        doc,
                        &sub_bytes,
                        res_dicts,
                        font_cache,
                        default_font,
                        visited_xobjs,
                        depth + 1,
                        out,
                    );
                    if out.len() > before_len {
                        push_newline(out);
                    }
                    if pushed_res {
                        res_dicts.pop();
                    }
                }
                if let Some(oid) = opt_id {
                    visited_xobjs.remove(&oid);
                }
            }
            _ => {}
        }
    }
}

fn extract_pdf_doc(doc: &Document) -> Result<ExtractedPdf, ConnectorError> {
    let pages = doc.get_pages();
    let mut page_entries: Vec<(u32, ObjectId)> = pages.into_iter().collect();
    page_entries.sort_unstable_by_key(|(pnum, _)| *pnum);

    let mut font_cache: HashMap<ObjectId, Arc<FontDecoder>> = HashMap::new();
    let default_font = Arc::new(FontDecoder::default());
    let mut page_texts = Vec::with_capacity(page_entries.len());

    for (_pnum, page_id) in &page_entries {
        let mut raw = String::new();
        if let Ok(content_bytes) = doc.get_page_content(*page_id) {
            let mut res_dicts: Vec<&Dictionary> = Vec::new();
            if let Ok((opt_inline, ref_ids)) = doc.get_page_resources(*page_id) {
                if let Some(d) = opt_inline {
                    res_dicts.push(d);
                }
                for rid in ref_ids {
                    if let Ok(Object::Dictionary(d)) = doc.get_object(rid) {
                        res_dicts.push(d);
                    }
                }
            }
            let mut visited_xobjs = HashSet::new();
            extract_content_ops(
                doc,
                &content_bytes,
                &mut res_dicts,
                &mut font_cache,
                &default_font,
                &mut visited_xobjs,
                0,
                &mut raw,
            );
        }
        page_texts.push(clean_pdf_page_text(&raw));
    }

    Ok(ExtractedPdf {
        page_count: page_entries.len(),
        form_feed_text: page_texts.join("\x0c"),
    })
}

fn is_safe_sql_ident(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// Open a SQLite database strictly READ-ONLY and extract structured row records per table.
pub fn extract_sqlite_tables(
    db_path: &str,
    requested_tables: Option<&[String]>,
    max_rows_per_table: usize,
) -> Result<Vec<ExtractedTable>, ConnectorError> {
    let safe_path = resolve_sandboxed_data_path(db_path)?;

    let conn = Connection::open_with_flags(
        safe_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;

    let tables: Vec<String> = match requested_tables {
        Some(list) if !list.is_empty() => {
            for t in list {
                if !is_safe_sql_ident(t) {
                    return Err(ConnectorError::InvalidIdentifier(t.clone()));
                }
            }
            list.to_vec()
        }
        _ => {
            let mut stmt = conn.prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
            )?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            let mut discovered = Vec::new();
            for name in rows {
                let n = name?;
                if is_safe_sql_ident(&n) {
                    discovered.push(n);
                }
            }
            discovered
        }
    };

    let limit = if max_rows_per_table == 0 {
        50_000
    } else {
        max_rows_per_table
    };

    let mut results = Vec::with_capacity(tables.len());
    for table in tables {
        let sql = format!("SELECT * FROM \"{}\" LIMIT {}", table, limit);
        let mut stmt = conn.prepare(&sql)?;
        let col_names: Vec<String> = stmt
            .column_names()
            .iter()
            .map(|c| c.to_string())
            .collect();

        let mut lines = String::new();
        let mut row_idx: usize = 0;

        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            row_idx += 1;
            let mut parts = Vec::with_capacity(col_names.len() + 2);
            parts.push(format!("table={}", table));
            parts.push(format!("row={}", row_idx));

            for (i, col) in col_names.iter().enumerate() {
                let val_str = match row.get_ref(i)? {
                    ValueRef::Null => "NULL".to_string(),
                    ValueRef::Integer(v) => v.to_string(),
                    ValueRef::Real(v) => format!("{}", v),
                    ValueRef::Text(bytes) => {
                        String::from_utf8_lossy(bytes)
                            .replace(['\n', '\r'], " ")
                            .trim()
                            .to_string()
                    }
                    ValueRef::Blob(b) => format!("<blob:{} bytes>", b.len()),
                };
                parts.push(format!("{}={}", col, val_str));
            }
            lines.push_str(&parts.join(" | "));
            lines.push('\n');
        }

        if row_idx > 0 {
            results.push(ExtractedTable {
                table_name: table,
                row_count: row_idx,
                record_lines: lines,
            });
        }
    }

    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sandbox_rejects_traversal_and_absolute_paths() {
        assert!(resolve_sandboxed_data_path("../.env").is_err());
        assert!(resolve_sandboxed_data_path("/etc/passwd").is_err());
        assert!(resolve_sandboxed_data_path("C:\\Windows\\win.ini").is_err());
        assert!(resolve_sandboxed_data_path("\\\\server\\share\\file.pdf").is_err());
    }

    #[test]
    fn pdf_dehyphenation_only_joins_across_linebreaks() {
        let raw = "We derive two 31 \n-\n tap FIR filters with order N - 1 and Section 2 — Filtering.";
        let cleaned = clean_pdf_page_text(raw);
        assert!(cleaned.contains("31-tap"));
        assert!(cleaned.contains("N - 1"));
        assert!(cleaned.contains("Section 2 — Filtering."));
    }

    #[test]
    fn extracts_form_xobject_with_differences_and_1byte_tounicode() {
        use lopdf::{dictionary, Stream};

        let mut doc = Document::with_version("1.4");

        let cmap_bytes = b"/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CMapType 2 def
1 begincodespacerange
<00><ff>
endcodespacerange
1 beginbfchar
<08><007a>
endbfchar
1 beginbfrange
<06><06><2264>
endbfrange
endcmap";
        let cmap_id = doc.add_object(Stream::new(dictionary! {}, cmap_bytes.to_vec()));

        let enc_dict = dictionary! {
            "Type" => "Encoding",
            "BaseEncoding" => "WinAnsiEncoding",
            "Differences" => vec![Object::Integer(5), Object::Name(b"f_l".to_vec())],
        };
        let enc_id = doc.add_object(enc_dict);

        let font_dict = dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "PalatinoLTStd-Roman",
            "Encoding" => enc_id,
            "ToUnicode" => cmap_id,
        };
        let font_id = doc.add_object(font_dict);

        let form_res = dictionary! {
            "Font" => dictionary! { "F1" => font_id },
        };
        let form_bytes = b"BT /F1 10 Tf (de\x05ation )Tj T* [(blood )20(\x05ow )]TJ (\x0610\x08)' ET";
        let mut form_stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Form",
                "FormType" => 1,
                "Resources" => form_res,
            },
            form_bytes.to_vec(),
        );
        let _ = form_stream.compress();
        let form_id = doc.add_object(form_stream);

        let page_content = Stream::new(dictionary! {}, b"/TPL1 Do".to_vec());
        let content_id = doc.add_object(page_content);

        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "Resources" => dictionary! {
                "XObject" => dictionary! { "TPL1" => form_id },
            },
            "Contents" => content_id,
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![Object::Reference(page_id)],
                "Count" => 1,
            }),
        );
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        doc.trailer.set("Root", catalog_id);

        let extracted = extract_pdf_doc(&doc).expect("should extract Form XObject text");
        assert_eq!(extracted.page_count, 1);
        assert!(
            extracted.form_feed_text.contains("deflation"),
            "extracted={:?}",
            extracted.form_feed_text
        );
        assert!(
            extracted.form_feed_text.contains("blood flow"),
            "extracted={:?}",
            extracted.form_feed_text
        );
        assert!(
            extracted.form_feed_text.contains("≤10z"),
            "extracted={:?}",
            extracted.form_feed_text
        );
    }

    #[test]
    fn extracts_direct_page_content_and_guards_cyclic_xobject() {
        use lopdf::{dictionary, Stream};

        let mut doc = Document::with_version("1.4");
        let loop_id = doc.new_object_id();
        let mut loop_stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Form",
                "FormType" => 1,
                "Resources" => dictionary! {
                    "XObject" => dictionary! { "LOOP" => loop_id },
                },
            },
            b"BT /F1 12 Tf (Direct loop text)Tj ET /LOOP Do".to_vec(),
        );
        let _ = loop_stream.compress();
        doc.objects.insert(loop_id, Object::Stream(loop_stream));

        let page_content = Stream::new(
            dictionary! {},
            b"BT /F1 12 Tf (Top level text)Tj ET /LOOP Do".to_vec(),
        );
        let content_id = doc.add_object(page_content);

        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "Resources" => dictionary! {
                "XObject" => dictionary! { "LOOP" => loop_id },
            },
            "Contents" => content_id,
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![Object::Reference(page_id)],
                "Count" => 1,
            }),
        );
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        doc.trailer.set("Root", catalog_id);

        let extracted = extract_pdf_doc(&doc).expect("should handle cyclic Form XObject safely");
        assert_eq!(extracted.page_count, 1);
        assert!(extracted.form_feed_text.contains("Top level text"));
        assert!(extracted.form_feed_text.contains("Direct loop text"));
    }
}
