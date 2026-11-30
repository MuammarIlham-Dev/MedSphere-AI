use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::connectors::extract_pdf_from_bytes;
use crate::triage::{evaluate_triage, SpecialtyRecommendation};

pub const MAX_REPORT_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Error)]
pub enum OcrError {
    #[error("empty report payload")]
    EmptyPayload,
    #[error("report exceeds maximum size of 20 MB")]
    TooLarge,
    #[error("unsupported file format (expected PDF, PNG, JPEG, BMP, or TIFF)")]
    UnsupportedFormat,
    #[error("OCR / extraction failed: {0}")]
    ExtractionFailed(String),
    #[error("no readable text detected in report")]
    NoTextDetected,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReportFileKind {
    Pdf,
    Png,
    Jpeg,
    Bmp,
    Tiff,
}

impl ReportFileKind {
    fn extension(self) -> &'static str {
        match self {
            Self::Pdf => "pdf",
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Bmp => "bmp",
            Self::Tiff => "tif",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ReportHighlights {
    pub impression_lines: Vec<String>,
    pub abnormal_labs: Vec<String>,
    pub critical_flags: Vec<String>,
    pub recommended_specialties: Vec<SpecialtyRecommendation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractedReport {
    pub filename: String,
    pub file_kind: ReportFileKind,
    pub extraction_method: String,
    pub extracted_text: String,
    pub char_count: usize,
    pub highlights: ReportHighlights,
}

struct TempPathGuard {
    path: PathBuf,
    is_dir: bool,
}

impl Drop for TempPathGuard {
    fn drop(&mut self) {
        if self.is_dir {
            let _ = std::fs::remove_dir_all(&self.path);
        } else {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

pub fn detect_file_kind(bytes: &[u8]) -> Option<ReportFileKind> {
    if bytes.starts_with(b"%PDF-") {
        return Some(ReportFileKind::Pdf);
    }
    if bytes.len() >= 8 && bytes[..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        return Some(ReportFileKind::Png);
    }
    if bytes.len() >= 3 && bytes[..3] == [0xFF, 0xD8, 0xFF] {
        return Some(ReportFileKind::Jpeg);
    }
    if bytes.len() >= 2 && bytes[..2] == [b'B', b'M'] {
        return Some(ReportFileKind::Bmp);
    }
    if bytes.len() >= 4
        && ((bytes[0] == b'I' && bytes[1] == b'I' && bytes[2] == 42 && bytes[3] == 0)
            || (bytes[0] == b'M' && bytes[1] == b'M' && bytes[2] == 0 && bytes[3] == 42))
    {
        return Some(ReportFileKind::Tiff);
    }
    None
}

fn try_tesseract(path: &Path) -> Option<String> {
    let out = Command::new("tesseract")
        .arg(path)
        .arg("stdout")
        .arg("--psm")
        .arg("6")
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

#[cfg(target_os = "windows")]
const WINRT_OCR_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function AwaitOp($op, $resultType) {
    $m = $asTaskGeneric.MakeGenericMethod($resultType)
    $t = $m.Invoke($null, @($op))
    $t.Wait(-1) | Out-Null
    return $t.Result
}
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
$path = [System.IO.Path]::GetFullPath($env:AEGIS_OCR_IMAGE_PATH)
$file = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
$stream = AwaitOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
    $decoder = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = AwaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    try {
        $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
        if ($null -eq $ocr) {
            $lang = New-Object Windows.Globalization.Language("en-US")
            $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
        }
        $res = AwaitOp ($ocr.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        ($res.Lines | ForEach-Object { $_.Text }) -join "`n"
    } finally {
        $bmp.Dispose()
    }
} finally {
    $stream.Dispose()
}
"#;

#[cfg(target_os = "windows")]
fn try_winrt_ocr(path: &Path) -> Result<String, OcrError> {
    let out = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", WINRT_OCR_SCRIPT])
        .env("AEGIS_OCR_IMAGE_PATH", path)
        .output()
        .map_err(|e| OcrError::ExtractionFailed(format!("failed launching WinRT OCR: {}", e)))?;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(OcrError::ExtractionFailed(format!(
            "WinRT OCR failed: {}",
            stderr.trim()
        )));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(not(target_os = "windows"))]
fn try_winrt_ocr(_path: &Path) -> Result<String, OcrError> {
    Err(OcrError::ExtractionFailed(
        "tesseract binary not found on PATH".into(),
    ))
}

fn ocr_image_file(path: &Path) -> Result<(String, &'static str), OcrError> {
    if let Some(txt) = try_tesseract(path) {
        return Ok((txt, "tesseract_ocr"));
    }
    let winrt_txt = try_winrt_ocr(path)?;
    Ok((winrt_txt, "windows_winrt_ocr"))
}

fn try_ocr_scanned_pdf(bytes: &[u8]) -> Result<(String, &'static str), OcrError> {
    let dir_path = std::env::temp_dir().join(format!("aegis_pdf_ocr_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir_path)
        .map_err(|e| OcrError::ExtractionFailed(format!("temp dir error: {}", e)))?;
    let _guard = TempPathGuard {
        path: dir_path.clone(),
        is_dir: true,
    };

    let pdf_path = dir_path.join("input.pdf");
    std::fs::write(&pdf_path, bytes)
        .map_err(|e| OcrError::ExtractionFailed(format!("temp pdf write error: {}", e)))?;

    let prefix = dir_path.join("page");
    let pdftoppm_ok = Command::new("pdftoppm")
        .arg("-png")
        .arg("-r")
        .arg("180")
        .arg("-l")
        .arg("6")
        .arg(&pdf_path)
        .arg(&prefix)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    if !pdftoppm_ok {
        return Err(OcrError::NoTextDetected);
    }

    let mut page_images: Vec<PathBuf> = std::fs::read_dir(&dir_path)
        .map_err(|e| OcrError::ExtractionFailed(e.to_string()))?
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| {
            p.extension()
                .and_then(|s| s.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("png"))
                .unwrap_or(false)
        })
        .collect();
    page_images.sort();

    let mut collected = String::new();
    let mut method = "scanned_pdf_ocr";
    for img in &page_images {
        if let Ok((txt, m)) = ocr_image_file(img) {
            if !txt.trim().is_empty() {
                if !collected.is_empty() {
                    collected.push_str("\n\n");
                }
                collected.push_str(&txt);
                method = m;
            }
        }
    }

    if collected.trim().is_empty() {
        return Err(OcrError::NoTextDetected);
    }
    Ok((collected, method))
}

pub fn parse_report_highlights(text: &str) -> ReportHighlights {
    let mut impression_lines = Vec::new();
    let mut abnormal_labs = Vec::new();

    const IMPRESSION_KEYS: &[&str] = &[
        "impression",
        "findings",
        "conclusion",
        "assessment",
        "diagnosis",
        "bi-rads",
        "birads",
        "recommendation",
    ];
    const LAB_KEYS: &[&str] = &[
        "high",
        "low",
        "abnormal",
        "critical",
        "positive",
        "elevated",
        "[h]",
        "[l]",
        "hba1c",
        "a1c",
        "glucose",
        "hemoglobin",
        "wbc",
        "platelet",
        "tsh",
        "creatinine",
        "egfr",
        "alt",
        "ast",
        "troponin",
        "d-dimer",
        "crp",
        "ldl",
        "hdl",
        "potassium",
        "sodium",
    ];

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.len() < 4 {
            continue;
        }
        let lower = line.to_lowercase();
        if IMPRESSION_KEYS.iter().any(|k| lower.contains(k)) && impression_lines.len() < 12 {
            impression_lines.push(line.to_string());
        } else if LAB_KEYS.iter().any(|k| lower.contains(k)) && abnormal_labs.len() < 20 {
            abnormal_labs.push(line.to_string());
        }
    }

    let triage = evaluate_triage(text, None, None, None, Some(text));
    ReportHighlights {
        impression_lines,
        abnormal_labs,
        critical_flags: triage.matched_red_flags,
        recommended_specialties: triage.recommended_specialties,
    }
}

pub fn extract_report(bytes: &[u8], filename: &str) -> Result<ExtractedReport, OcrError> {
    if bytes.is_empty() {
        return Err(OcrError::EmptyPayload);
    }
    if bytes.len() > MAX_REPORT_BYTES {
        return Err(OcrError::TooLarge);
    }
    let kind = detect_file_kind(bytes).ok_or(OcrError::UnsupportedFormat)?;
    let clean_name = Path::new(filename)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("uploaded_report")
        .to_string();

    let (extracted_text, extraction_method) = match kind {
        ReportFileKind::Pdf => {
            let pdf = extract_pdf_from_bytes(bytes)
                .map_err(|e| OcrError::ExtractionFailed(e.to_string()))?;
            let plain = pdf.form_feed_text.replace('\x0c', "\n\n").trim().to_string();
            let non_ws = plain.chars().filter(|c| !c.is_whitespace()).count();
            if non_ws >= 40 {
                (plain, "pdf_native_text".to_string())
            } else {
                let (ocr_txt, m) = try_ocr_scanned_pdf(bytes)?;
                (ocr_txt, format!("pdf_{}", m))
            }
        }
        ReportFileKind::Png | ReportFileKind::Jpeg | ReportFileKind::Bmp | ReportFileKind::Tiff => {
            let tmp_path = std::env::temp_dir().join(format!(
                "aegis_ocr_{}.{}",
                Uuid::new_v4(),
                kind.extension()
            ));
            let _guard = TempPathGuard {
                path: tmp_path.clone(),
                is_dir: false,
            };
            std::fs::write(&tmp_path, bytes)
                .map_err(|e| OcrError::ExtractionFailed(format!("temp image write failed: {}", e)))?;
            let (txt, m) = ocr_image_file(&tmp_path)?;
            if txt.trim().is_empty() {
                return Err(OcrError::NoTextDetected);
            }
            (txt, m.to_string())
        }
    };

    let highlights = parse_report_highlights(&extracted_text);
    let char_count = extracted_text.chars().count();
    Ok(ExtractedReport {
        filename: clean_name,
        file_kind: kind,
        extraction_method,
        extracted_text,
        char_count,
        highlights,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_or_empty_payloads() {
        assert!(matches!(extract_report(&[], "empty.png"), Err(OcrError::EmptyPayload)));
        assert!(matches!(
            extract_report(b"#!/bin/sh\nrm -rf /", "fake.png"),
            Err(OcrError::UnsupportedFormat)
        ));
        assert!(matches!(
            detect_file_kind(b"%PDF-1.4\n"),
            Some(ReportFileKind::Pdf)
        ));
    }

    #[test]
    fn parses_structured_lab_and_radiology_highlights() {
        let sample = "PATIENT LAB PANEL\n\
                      HbA1c: 9.4 % HIGH (Ref < 5.7%)\n\
                      Fasting Glucose: 248 mg/dL HIGH\n\
                      IMPRESSION: Benign-appearing cyst, BI-RADS 2 follow-up in 12 months.";
        let hi = parse_report_highlights(sample);
        assert!(!hi.impression_lines.is_empty());
        assert!(hi.abnormal_labs.iter().any(|l| l.contains("9.4")));
        assert!(hi
            .recommended_specialties
            .iter()
            .any(|s| s.specialty == "Endocrinology"));
    }

    #[test]
    fn extracts_pdf_report_bytes_and_flags_critical_terms() {
        use lopdf::{dictionary, Document, Object, Stream};

        let mut doc = Document::with_version("1.4");
        let page_content = Stream::new(
            dictionary! {},
            b"BT /F1 12 Tf (CT CHEST REPORT FINDINGS: Small right pneumothorax noted. HbA1c 8.2% HIGH.)Tj ET".to_vec(),
        );
        let content_id = doc.add_object(page_content);
        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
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

        let mut pdf_bytes = Vec::new();
        doc.save_to(&mut pdf_bytes).expect("save in-memory PDF");

        let report = extract_report(&pdf_bytes, "chest_ct.pdf").expect("should extract PDF report");
        assert_eq!(report.file_kind, ReportFileKind::Pdf);
        assert_eq!(report.extraction_method, "pdf_native_text");
        assert!(!report.highlights.critical_flags.is_empty());
    }
}
