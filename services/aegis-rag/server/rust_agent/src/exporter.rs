use std::io::{BufWriter, Cursor};
use std::process::Command;

use docx_rs::*;
use printpdf::*;
use rust_xlsxwriter::{Format, Workbook};
use serde::Deserialize;
use thiserror::Error;

use crate::formatter::{format_latex_document, format_verified_answer, ResponseFormat};
use crate::verifier::VerifiedAnswer;

#[derive(Debug, Error)]
pub enum ExportError {
    #[error("XLSX generation failed: {0}")]
    Xlsx(String),
    #[error("DOCX generation failed: {0}")]
    Docx(String),
    #[error("PDF generation failed: {0}")]
    Pdf(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Pdf,
    LatexPdf,
    Docx,
    Xlsx,
    Latex,
    Markdown,
    Csv,
}

pub struct ExportedArtifact {
    pub bytes: Vec<u8>,
    pub content_type: &'static str,
    pub filename: String,
}

pub fn export_verified_answer(
    ans: &VerifiedAnswer,
    format: ExportFormat,
    title: &str,
) -> Result<ExportedArtifact, ExportError> {
    let clean_stem: String = title
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '_' })
        .take(40)
        .collect();
    let stem = if clean_stem.trim_matches('_').is_empty() {
        "aegis_report".to_string()
    } else {
        clean_stem.trim_matches('_').to_string()
    };

    match format {
        ExportFormat::Latex => {
            let tex = format_latex_document(ans, title);
            Ok(ExportedArtifact {
                bytes: tex.into_bytes(),
                content_type: "application/x-tex; charset=utf-8",
                filename: format!("{}.tex", stem),
            })
        }
        ExportFormat::Markdown => {
            let md = format!(
                "# {}\n\n**Status:** `{}` ({}/{} verified claims)\n\n{}\n",
                title,
                ans.status,
                ans.verification.verified_claims,
                ans.verification.total_claims,
                format_verified_answer(ans, ResponseFormat::Markdown, title)
            );
            Ok(ExportedArtifact {
                bytes: md.into_bytes(),
                content_type: "text/markdown; charset=utf-8",
                filename: format!("{}.md", stem),
            })
        }
        ExportFormat::Csv => {
            let csv = build_csv(ans);
            Ok(ExportedArtifact {
                bytes: csv.into_bytes(),
                content_type: "text/csv; charset=utf-8",
                filename: format!("{}.csv", stem),
            })
        }
        ExportFormat::Xlsx => {
            let bytes = build_xlsx(ans, title)?;
            Ok(ExportedArtifact {
                bytes,
                content_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                filename: format!("{}.xlsx", stem),
            })
        }
        ExportFormat::Docx => {
            let bytes = build_docx(ans, title)?;
            Ok(ExportedArtifact {
                bytes,
                content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                filename: format!("{}.docx", stem),
            })
        }
        ExportFormat::Pdf => {
            let bytes = build_native_pdf(ans, title)?;
            Ok(ExportedArtifact {
                bytes,
                content_type: "application/pdf",
                filename: format!("{}.pdf", stem),
            })
        }
        ExportFormat::LatexPdf => {
            /* Attempt full LaTeX compilation (lualatex/pdflatex) for complex engineering math;
             * automatically falls back to pure-Rust printpdf if TeX is not installed. */
            let bytes = match compile_latex_to_pdf(ans, title) {
                Ok(pdf_bytes) => pdf_bytes,
                Err(_) => build_native_pdf(ans, title)?,
            };
            Ok(ExportedArtifact {
                bytes,
                content_type: "application/pdf",
                filename: format!("{}.pdf", stem),
            })
        }
    }
}

fn csv_escape(s: &str) -> String {
    if s.contains(',') || s.contains('"') || s.contains('\n') || s.contains('\r') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

fn build_csv(ans: &VerifiedAnswer) -> String {
    let mut out = String::from(
        "claim_index,passed,claim_text,cited_chunk_ids,lexical_overlap,failure_reason\n",
    );
    for (i, a) in ans.verification.claim_audits.iter().enumerate() {
        let ids: String = a
            .cited_chunk_ids
            .iter()
            .map(|id| id.to_string())
            .collect::<Vec<_>>()
            .join(";");
        out.push_str(&format!(
            "{},{},{},{},{:.3},{}\n",
            i + 1,
            a.passed,
            csv_escape(&a.claim_text),
            csv_escape(&ids),
            a.lexical_overlap,
            csv_escape(a.failure_reason.as_deref().unwrap_or(""))
        ));
    }
    out
}

fn build_xlsx(ans: &VerifiedAnswer, title: &str) -> Result<Vec<u8>, ExportError> {
    let mut wb = Workbook::new();
    let header_fmt = Format::new().set_bold();

    /* Sheet 1: Verified Summary & Citations */
    let ws1 = wb.add_worksheet();
    ws1.set_name("Verified Citations")
        .map_err(|e| ExportError::Xlsx(e.to_string()))?;

    ws1.write_string_with_format(0, 0, "Report Title", &header_fmt)
        .map_err(|e| ExportError::Xlsx(e.to_string()))?;
    ws1.write_string(0, 1, title)
        .map_err(|e| ExportError::Xlsx(e.to_string()))?;
    ws1.write_string_with_format(1, 0, "Status", &header_fmt)
        .map_err(|e| ExportError::Xlsx(e.to_string()))?;
    ws1.write_string(1, 1, &ans.status)
        .map_err(|e| ExportError::Xlsx(e.to_string()))?;
    ws1.write_string_with_format(2, 0, "Verified Answer", &header_fmt)
        .map_err(|e| ExportError::Xlsx(e.to_string()))?;
    ws1.write_string(2, 1, &ans.answer)
        .map_err(|e| ExportError::Xlsx(e.to_string()))?;

    let cols = [
        "Ref #",
        "Chunk ID",
        "Source ID",
        "Section / Page",
        "Byte Span",
        "Verbatim Quote",
        "Dense Score",
        "BM25 Score",
    ];
    for (c, name) in cols.iter().enumerate() {
        ws1.write_string_with_format(4, c as u16, *name, &header_fmt)
            .map_err(|e| ExportError::Xlsx(e.to_string()))?;
    }
    for (idx, cite) in ans.citations.iter().enumerate() {
        let row = (5 + idx) as u32;
        ws1.write_number(row, 0, (idx + 1) as f64).ok();
        ws1.write_string(row, 1, &cite.chunk_id.to_string()).ok();
        ws1.write_string(row, 2, &cite.source_id).ok();
        ws1.write_string(row, 3, &cite.section_path).ok();
        ws1.write_string(row, 4, &format!("{}..{}", cite.start_byte, cite.end_byte))
            .ok();
        ws1.write_string(row, 5, &cite.verbatim_quote).ok();
        ws1.write_number(row, 6, cite.dense_score as f64).ok();
        ws1.write_number(row, 7, cite.sparse_score as f64).ok();
    }

    /* Sheet 2: Per-Claim Audit Log */
    let ws2 = wb.add_worksheet();
    ws2.set_name("Per-Claim Audit")
        .map_err(|e| ExportError::Xlsx(e.to_string()))?;
    let audit_cols = [
        "Claim #",
        "Status",
        "Atomic Claim",
        "Cited Chunk IDs",
        "Lexical Overlap",
        "Failure Reason",
    ];
    for (c, name) in audit_cols.iter().enumerate() {
        ws2.write_string_with_format(0, c as u16, *name, &header_fmt)
            .map_err(|e| ExportError::Xlsx(e.to_string()))?;
    }
    for (idx, a) in ans.verification.claim_audits.iter().enumerate() {
        let row = (1 + idx) as u32;
        let ids: String = a
            .cited_chunk_ids
            .iter()
            .map(|id| id.to_string())
            .collect::<Vec<_>>()
            .join(", ");
        ws2.write_number(row, 0, (idx + 1) as f64).ok();
        ws2.write_string(row, 1, if a.passed { "PASS" } else { "FAIL" })
            .ok();
        ws2.write_string(row, 2, &a.claim_text).ok();
        ws2.write_string(row, 3, &ids).ok();
        ws2.write_number(row, 4, a.lexical_overlap as f64).ok();
        ws2.write_string(row, 5, a.failure_reason.as_deref().unwrap_or("—"))
            .ok();
    }

    wb.save_to_buffer()
        .map_err(|e| ExportError::Xlsx(e.to_string()))
}

fn build_docx(ans: &VerifiedAnswer, title: &str) -> Result<Vec<u8>, ExportError> {
    let mut doc = Docx::new()
        .add_paragraph(
            Paragraph::new()
                .add_run(Run::new().add_text(title).bold().size(32)),
        )
        .add_paragraph(
            Paragraph::new().add_run(
                Run::new()
                    .add_text(format!(
                        "Verification Status: {}  |  Verified Claims: {}/{}",
                        ans.status,
                        ans.verification.verified_claims,
                        ans.verification.total_claims
                    ))
                    .italic()
                    .size(20),
            ),
        )
        .add_paragraph(
            Paragraph::new().add_run(Run::new().add_text("Verified Response").bold().size(24)),
        )
        .add_paragraph(
            Paragraph::new().add_run(Run::new().add_text(&ans.answer).size(22)),
        );

    if !ans.citations.is_empty() {
        doc = doc.add_paragraph(
            Paragraph::new().add_run(Run::new().add_text("Verified Source Citations").bold().size(24)),
        );
        let mut rows = vec![TableRow::new(vec![
            TableCell::new().add_paragraph(Paragraph::new().add_run(Run::new().add_text("Ref").bold())),
            TableCell::new().add_paragraph(Paragraph::new().add_run(Run::new().add_text("Source").bold())),
            TableCell::new().add_paragraph(Paragraph::new().add_run(Run::new().add_text("Section / Span").bold())),
            TableCell::new().add_paragraph(Paragraph::new().add_run(Run::new().add_text("Verbatim Quote").bold())),
        ])];

        for (i, c) in ans.citations.iter().enumerate() {
            rows.push(TableRow::new(vec![
                TableCell::new().add_paragraph(Paragraph::new().add_run(Run::new().add_text(format!("[{}]", i + 1)))),
                TableCell::new().add_paragraph(Paragraph::new().add_run(Run::new().add_text(&c.source_id))),
                TableCell::new().add_paragraph(Paragraph::new().add_run(Run::new().add_text(format!(
                    "{} ({}..{})",
                    c.section_path, c.start_byte, c.end_byte
                )))),
                TableCell::new().add_paragraph(Paragraph::new().add_run(Run::new().add_text(&c.verbatim_quote))),
            ]));
        }
        doc = doc.add_table(Table::new(rows));
    }

    let mut buf = Cursor::new(Vec::new());
    doc.build()
        .pack(&mut buf)
        .map_err(|e| ExportError::Docx(e.to_string()))?;
    Ok(buf.into_inner())
}

fn wrap_lines(text: &str, max_chars: usize) -> Vec<String> {
    let mut lines = Vec::new();
    for para in text.split('\n') {
        let mut cur = String::new();
        for word in para.split_whitespace() {
            if cur.is_empty() {
                cur.push_str(word);
            } else if cur.len() + 1 + word.len() <= max_chars {
                cur.push(' ');
                cur.push_str(word);
            } else {
                lines.push(cur);
                cur = word.to_string();
            }
        }
        if !cur.is_empty() {
            lines.push(cur);
        }
    }
    lines
}

fn build_native_pdf(ans: &VerifiedAnswer, title: &str) -> Result<Vec<u8>, ExportError> {
    let (doc, page1, layer1) = PdfDocument::new(title, Mm(210.0), Mm(297.0), "Layer 1");
    let layer = doc.get_page(page1).get_layer(layer1);
    let font_bold = doc
        .add_builtin_font(BuiltinFont::HelveticaBold)
        .map_err(|e| ExportError::Pdf(e.to_string()))?;
    let font_reg = doc
        .add_builtin_font(BuiltinFont::Helvetica)
        .map_err(|e| ExportError::Pdf(e.to_string()))?;

    let mut y = 275.0f32;
    layer.use_text(title, 16.0, Mm(18.0), Mm(y), &font_bold);
    y -= 9.0;
    layer.use_text(
        format!(
            "Status: {} | Verified Claims: {}/{}",
            ans.status, ans.verification.verified_claims, ans.verification.total_claims
        ),
        10.0,
        Mm(18.0),
        Mm(y),
        &font_reg,
    );
    y -= 10.0;

    layer.use_text("Verified Response", 12.0, Mm(18.0), Mm(y), &font_bold);
    y -= 7.0;
    for line in wrap_lines(&ans.answer, 88) {
        if y < 22.0 {
            break;
        }
        layer.use_text(line, 10.5, Mm(18.0), Mm(y), &font_reg);
        y -= 5.5;
    }

    if !ans.citations.is_empty() && y > 35.0 {
        y -= 6.0;
        layer.use_text("Verified Source Citations", 12.0, Mm(18.0), Mm(y), &font_bold);
        y -= 7.0;
        for (i, c) in ans.citations.iter().enumerate() {
            if y < 22.0 {
                break;
            }
            let header = format!(
                "[{}] {} ({}, bytes {}..{}) | dense={:.3} bm25={:.2}",
                i + 1,
                c.source_id,
                c.section_path,
                c.start_byte,
                c.end_byte,
                c.dense_score,
                c.sparse_score
            );
            layer.use_text(header, 9.5, Mm(18.0), Mm(y), &font_bold);
            y -= 5.0;
            for qline in wrap_lines(&format!("\"{}\"", c.verbatim_quote), 90) {
                if y < 20.0 {
                    break;
                }
                layer.use_text(qline, 9.0, Mm(22.0), Mm(y), &font_reg);
                y -= 4.8;
            }
            y -= 2.5;
        }
    }

    let mut out = BufWriter::new(Vec::new());
    doc.save(&mut out)
        .map_err(|e| ExportError::Pdf(e.to_string()))?;
    out.into_inner()
        .map_err(|e| ExportError::Pdf(e.to_string()))
}

fn compile_latex_to_pdf(ans: &VerifiedAnswer, title: &str) -> Result<Vec<u8>, ExportError> {
    let dir = std::env::temp_dir().join(format!("aegis_tex_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir)?;
    let tex_path = dir.join("report.tex");
    std::fs::write(&tex_path, format_latex_document(ans, title))?;

    let engine = if Command::new("lualatex").arg("--version").output().is_ok() {
        "lualatex"
    } else {
        "pdflatex"
    };

    let status = Command::new(engine)
        .args(["-interaction=nonstopmode", "-halt-on-error", "report.tex"])
        .current_dir(&dir)
        .status()?;
    if !status.success() {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(ExportError::Pdf(format!("{} failed", engine)));
    }

    let pdf_bytes = std::fs::read(dir.join("report.pdf"))?;
    let _ = std::fs::remove_dir_all(&dir);
    Ok(pdf_bytes)
}
