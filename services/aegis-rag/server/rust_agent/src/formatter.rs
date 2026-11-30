use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::verifier::VerifiedAnswer;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ResponseFormat {
    /// Clean prose with inline [1][2] citations and preserved $...$/$$...$$ LaTeX math.
    Markdown,
    /// Full publication-ready LaTeX document (amsmath + booktabs + evidence table).
    Latex,
    /// Structured bullet list with inline [1][2] citations.
    Bullets,
    /// Structured Markdown evidence table mapping every verified claim to its source.
    Table,
    /// Raw plain text (legacy mode).
    Plain,
}

impl Default for ResponseFormat {
    fn default() -> Self {
        Self::Markdown
    }
}

pub fn escape_latex(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    let mut in_math = false;
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        let ch = chars[i];
        /* Preserve $...$ and $$...$$ math blocks verbatim so engineering formulas compile */
        if ch == '$' {
            in_math = !in_math;
            out.push('$');
            i += 1;
            continue;
        }
        if in_math {
            out.push(ch);
            i += 1;
            continue;
        }
        match ch {
            '\\' => out.push_str("\\textbackslash{}"),
            '&' => out.push_str("\\&"),
            '%' => out.push_str("\\%"),
            '#' => out.push_str("\\#"),
            '_' => out.push_str("\\_"),
            '{' => out.push_str("\\{"),
            '}' => out.push_str("\\}"),
            '~' => out.push_str("\\textasciitilde{}"),
            '^' => out.push_str("\\textasciicircum{}"),
            _ => out.push(ch),
        }
        i += 1;
    }
    out
}

fn build_citation_index(ans: &VerifiedAnswer) -> HashMap<u64, usize> {
    let mut map = HashMap::new();
    for (idx, c) in ans.citations.iter().enumerate() {
        map.entry(c.chunk_id).or_insert(idx + 1);
    }
    map
}

fn format_inline_markers(chunk_ids: &[u64], cite_map: &HashMap<u64, usize>) -> String {
    let mut nums: Vec<usize> = chunk_ids
        .iter()
        .filter_map(|id| cite_map.get(id).copied())
        .collect();
    nums.sort_unstable();
    nums.dedup();
    nums.iter()
        .map(|n| format!("[{}]", n))
        .collect::<Vec<_>>()
        .join("")
}

fn format_claim_markers(
    claim_order_idx: usize,
    claim_text: &str,
    chunk_ids: &[u64],
    cite_map: &HashMap<u64, usize>,
    ans: &VerifiedAnswer,
    passed_count: usize,
) -> String {
    if ans.citations.len() == passed_count && claim_order_idx < ans.citations.len() {
        let cite_chunk = ans.citations[claim_order_idx].chunk_id;
        if chunk_ids.contains(&cite_chunk) {
            return format!("[{}]", claim_order_idx + 1);
        }
    }

    let claim_words: Vec<String> = claim_text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 3)
        .map(|w| w.to_lowercase())
        .collect();

    let mut nums = Vec::new();
    for cid in chunk_ids {
        let matching: Vec<(usize, &str)> = ans
            .citations
            .iter()
            .enumerate()
            .filter(|(_, c)| c.chunk_id == *cid)
            .map(|(i, c)| (i + 1, c.verbatim_quote.as_str()))
            .collect();
        if matching.len() == 1 {
            nums.push(matching[0].0);
        } else if matching.len() > 1 {
            let best = matching
                .iter()
                .max_by_key(|(_, q)| {
                    let ql = q.to_lowercase();
                    claim_words.iter().filter(|w| ql.contains(w.as_str())).count()
                })
                .map(|(num, _)| *num)
                .unwrap_or(matching[0].0);
            nums.push(best);
        } else if let Some(&n) = cite_map.get(cid) {
            nums.push(n);
        }
    }
    if nums.is_empty() {
        return format_inline_markers(chunk_ids, cite_map);
    }
    nums.sort_unstable();
    nums.dedup();
    nums.iter().map(|n| format!("[{}]", n)).collect::<Vec<_>>().join("")
}

pub fn format_verified_answer(ans: &VerifiedAnswer, fmt: ResponseFormat, title: &str) -> String {
    if ans.status != "ANSWERED" {
        return match fmt {
            ResponseFormat::Latex => format_latex_document(ans, title),
            _ => ans.answer.clone(),
        };
    }

    let cite_map = build_citation_index(ans);
    let passed_claims: Vec<_> = ans
        .verification
        .claim_audits
        .iter()
        .filter(|a| a.passed)
        .collect();
    let passed_count = passed_claims.len();

    match fmt {
        ResponseFormat::Plain => ans.answer.clone(),
        ResponseFormat::Markdown => {
            let mut parts = Vec::new();
            for (idx, c) in passed_claims.iter().enumerate() {
                let markers = format_claim_markers(
                    idx,
                    &c.claim_text,
                    &c.cited_chunk_ids,
                    &cite_map,
                    ans,
                    passed_count,
                );
                if markers.is_empty() {
                    parts.push(c.claim_text.trim().to_string());
                } else {
                    parts.push(format!("{} {}", c.claim_text.trim(), markers));
                }
            }
            let mut md = parts.join(" ");
            if !ans.citations.is_empty() {
                md.push_str("\n\n### Verified Sources\n");
                for (i, c) in ans.citations.iter().enumerate() {
                    let sec = if c.section_path.is_empty() {
                        "root"
                    } else {
                        &c.section_path
                    };
                    md.push_str(&format!(
                        "- **[{}]** `{}` ({}, bytes {}–{}): \"{}\"\n",
                        i + 1,
                        c.source_id,
                        sec,
                        c.start_byte,
                        c.end_byte,
                        c.verbatim_quote
                    ));
                }
            }
            md
        }
        ResponseFormat::Bullets => {
            let mut out = String::new();
            for (idx, c) in passed_claims.iter().enumerate() {
                let markers = format_claim_markers(
                    idx,
                    &c.claim_text,
                    &c.cited_chunk_ids,
                    &cite_map,
                    ans,
                    passed_count,
                );
                out.push_str(&format!("- {} {}\n", c.claim_text.trim(), markers));
            }
            out.trim_end().to_string()
        }
        ResponseFormat::Table => {
            let mut out = String::from("| # | Verified Claim | Citations | Grounding Overlap |\n| ---: | :--- | :--- | ---: |\n");
            for (i, c) in passed_claims.iter().enumerate() {
                let markers = format_claim_markers(
                    i,
                    &c.claim_text,
                    &c.cited_chunk_ids,
                    &cite_map,
                    ans,
                    passed_count,
                );
                let safe_text = c.claim_text.replace('|', "\\|");
                out.push_str(&format!(
                    "| {} | {} | {} | {:.0}% |\n",
                    i + 1,
                    safe_text,
                    markers,
                    c.lexical_overlap * 100.0
                ));
            }
            out
        }
        ResponseFormat::Latex => format_latex_document(ans, title),
    }
}

pub fn format_latex_document(ans: &VerifiedAnswer, title: &str) -> String {
    let cite_map = build_citation_index(ans);
    let passed_claims: Vec<_> = ans
        .verification
        .claim_audits
        .iter()
        .filter(|a| a.passed)
        .collect();
    let passed_count = passed_claims.len();
    let safe_title = escape_latex(title);

    let mut tex = String::from(
        "\\documentclass[11pt,a4paper]{article}\n\
        \\usepackage[margin=1in]{geometry}\n\
        \\usepackage{amsmath,amssymb,booktabs,hyperref,xcolor}\n\
        \\usepackage[T1]{fontenc}\n\
        \\usepackage[utf8]{inputenc}\n\
        \\hypersetup{colorlinks=true,linkcolor=blue,citecolor=teal}\n\n",
    );
    tex.push_str(&format!("\\title{{{}}}\n", safe_title));
    tex.push_str("\\author{AegisRAG Zero-Hallucination Verification Engine}\n");
    tex.push_str("\\date{\\today}\n\n\\begin{document}\n\\maketitle\n\n");

    let badge_color = if ans.status == "ANSWERED" {
        "teal"
    } else {
        "orange"
    };
    tex.push_str(&format!(
        "\\noindent\\textbf{{Verification Status:}} \\textcolor{{{}}}{{\\texttt{{{}}}}} \\quad\n\
        \\textbf{{Verified Claims:}} {}/{} \\quad\n\
        \\textbf{{Strictness:}} \\texttt{{{}}}\\\\[0.8em]\n\n",
        badge_color,
        escape_latex(&ans.status),
        ans.verification.verified_claims,
        ans.verification.total_claims,
        escape_latex(&format!("{:?}", ans.verification.strictness))
    ));

    tex.push_str("\\section*{Verified Response}\n");
    if ans.status != "ANSWERED" {
        tex.push_str(&format!("{}\n\n", escape_latex(&ans.answer)));
        if let Some(reason) = &ans.abstention_reason {
            tex.push_str(&format!(
                "\\noindent\\textbf{{Abstention Reason:}} \\texttt{{{}}}\n\n",
                escape_latex(reason)
            ));
        }
    } else {
        tex.push_str("\\begin{enumerate}\n");
        for (idx, c) in passed_claims.iter().enumerate() {
            let markers = format_claim_markers(
                idx,
                &c.claim_text,
                &c.cited_chunk_ids,
                &cite_map,
                ans,
                passed_count,
            );
            tex.push_str(&format!(
                "  \\item {} \\textsuperscript{{\\texttt{{{}}}}}\n",
                escape_latex(c.claim_text.trim()),
                escape_latex(&markers)
            ));
        }
        tex.push_str("\\end{enumerate}\n\n");
    }

    if !ans.citations.is_empty() {
        tex.push_str("\\section*{Verified Source Evidence}\n");
        tex.push_str("\\begin{tabular}{r l l r r}\n\\toprule\n");
        tex.push_str("\\textbf{Ref} & \\textbf{Source} & \\textbf{Section / Page} & \\textbf{Dense} & \\textbf{BM25} \\\\\n\\midrule\n");
        for (i, c) in ans.citations.iter().enumerate() {
            let sec = if c.section_path.is_empty() {
                "root"
            } else {
                &c.section_path
            };
            tex.push_str(&format!(
                "[{}] & \\texttt{{{}}} & {} & {:.3} & {:.2} \\\\\n",
                i + 1,
                escape_latex(&c.source_id),
                escape_latex(sec),
                c.dense_score,
                c.sparse_score
            ));
        }
        tex.push_str("\\bottomrule\n\\end{tabular}\n\n");

        tex.push_str("\\subsection*{Verbatim Source Spans}\n\\begin{itemize}\n");
        for (i, c) in ans.citations.iter().enumerate() {
            tex.push_str(&format!(
                "  \\item \\textbf{{[{}]}} (\\texttt{{{}}}, bytes {}--{}): ``{}''\n",
                i + 1,
                escape_latex(&c.source_id),
                c.start_byte,
                c.end_byte,
                escape_latex(&c.verbatim_quote)
            ));
        }
        tex.push_str("\\end{itemize}\n");
    }

    tex.push_str("\\end{document}\n");
    tex
}
