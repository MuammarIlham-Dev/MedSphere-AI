use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum UrgencyLevel {
    Emergency,
    Urgent,
    Routine,
    SelfCareInfo,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpecialtyRecommendation {
    pub specialty: String,
    pub score: i32,
    pub reason: String,
    pub icd10_hints: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TriageDecision {
    pub urgency: UrgencyLevel,
    pub emergency_triggered: bool,
    pub matched_red_flags: Vec<String>,
    pub emergency_instructions: Option<String>,
    pub recommended_specialties: Vec<SpecialtyRecommendation>,
}

const NEGATION_CUES: &[&str] = &[
    "no ",
    "not ",
    "denies ",
    "denied ",
    "without ",
    "negative for ",
    "never ",
    "ruled out ",
    "absence of ",
    "no history of ",
    "free of ",
    "don't have ",
    "do not have ",
    "doesn't have ",
    "does not have ",
];

fn split_clauses(text: &str) -> Vec<String> {
    let normalized = text
        .to_lowercase()
        .replace(" but ", "\n")
        .replace(" however ", "\n")
        .replace(" except ", "\n")
        .replace(['.', ';', '\n', '!', '?'], "\n");
    normalized
        .split('\n')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn contains_word_boundary(haystack: &str, needle: &str) -> Option<usize> {
    let mut offset = 0usize;
    while let Some(rel) = haystack[offset..].find(needle) {
        let idx = offset + rel;
        let end = idx + needle.len();
        let before_ok = idx == 0
            || !haystack[..idx]
                .chars()
                .next_back()
                .map(|c| c.is_alphanumeric())
                .unwrap_or(false);
        let after_ok = end >= haystack.len()
            || !haystack[end..]
                .chars()
                .next()
                .map(|c| c.is_alphanumeric())
                .unwrap_or(false);
        if before_ok && after_ok {
            return Some(idx);
        }
        offset = idx + 1;
        if offset >= haystack.len() {
            break;
        }
    }
    None
}

fn has_non_negated_term(clauses: &[String], needle: &str) -> bool {
    for clause in clauses {
        if let Some(pos) = contains_word_boundary(clause, needle) {
            let prefix_start = pos.saturating_sub(48);
            let prefix = &clause[prefix_start..pos];
            // If a negation phrase appears in the recent prefix without an intervening transition, skip.
            let negated = NEGATION_CUES.iter().any(|cue| {
                if let Some(cpos) = prefix.rfind(cue) {
                    let between = &prefix[cpos..];
                    !between.contains("now has")
                        && !between.contains("developed")
                        && !between.contains("started having")
                } else {
                    false
                }
            });
            if !negated {
                return true;
            }
        }
    }
    false
}

fn any_positive(clauses: &[String], terms: &[&str]) -> bool {
    terms.iter().any(|t| has_non_negated_term(clauses, t))
}

struct SpecialtyRule {
    specialty: &'static str,
    icd10_hints: &'static [&'static str],
    keywords: &'static [&'static str],
    rationale: &'static str,
}

const SPECIALTY_RULES: &[SpecialtyRule] = &[
    SpecialtyRule {
        specialty: "Cardiology",
        icd10_hints: &["I20-I25 Coronary", "I10 Hypertension"],
        keywords: &[
            "chest pain",
            "chest tightness",
            "chest pressure",
            "palpitations",
            "heart",
            "blood pressure",
            "hypertension",
            "arrhythmia",
            "tachycardia",
            "angina",
            "troponin",
            "ecg",
            "ekg",
        ],
        rationale: "Cardiovascular symptoms or cardiac biomarker/rhythm findings",
    },
    SpecialtyRule {
        specialty: "Pulmonology",
        icd10_hints: &["J44 COPD", "J45 Asthma", "J18 Pneumonia"],
        keywords: &[
            "cough",
            "shortness of breath",
            "dyspnea",
            "wheezing",
            "asthma",
            "copd",
            "bronchitis",
            "pneumonia",
            "sputum",
            "inhaler",
            "pleural",
            "chest x-ray",
        ],
        rationale: "Respiratory symptoms or lower airway/lung findings",
    },
    SpecialtyRule {
        specialty: "Neurology",
        icd10_hints: &["G43 Migraine", "G40 Seizure", "R51 Headache"],
        keywords: &[
            "headache",
            "migraine",
            "seizure",
            "numbness",
            "tingling",
            "tremor",
            "vertigo",
            "dizziness",
            "weakness",
            "memory loss",
            "slurred speech",
            "vision loss",
        ],
        rationale: "Neurological complaints involving headache, sensation, balance, or motor function",
    },
    SpecialtyRule {
        specialty: "Gastroenterology",
        icd10_hints: &["K21 GERD", "K50-K52 Bowel", "K80 Biliary"],
        keywords: &[
            "abdominal pain",
            "stomach pain",
            "nausea",
            "vomiting",
            "diarrhea",
            "constipation",
            "heartburn",
            "acid reflux",
            "bloating",
            "jaundice",
            "liver",
            "alt",
            "ast",
        ],
        rationale: "Gastrointestinal, hepatobiliary, or digestive tract findings",
    },
    SpecialtyRule {
        specialty: "Oncology / Breast Surgery",
        icd10_hints: &["N63 Breast Mass", "C50 Breast Neoplasm"],
        keywords: &[
            "breast lump",
            "breast mass",
            "breast pain",
            "mammogram",
            "bi-rads",
            "birads",
            "dimpled skin",
            "skin dimpling",
            "peau d'orange",
            "nipple discharge",
            "nipple retraction",
            "axillary",
            "biopsy",
            "tumor",
            "malignancy",
        ],
        rationale: "Breast lesion, abnormal mammography/BI-RADS, or suspected oncologic evaluation",
    },
    SpecialtyRule {
        specialty: "Endocrinology",
        icd10_hints: &["E11 Type 2 Diabetes", "E03 Hypothyroidism"],
        keywords: &[
            "diabetes",
            "hba1c",
            "a1c",
            "glucose",
            "blood sugar",
            "thyroid",
            "tsh",
            "hypothyroid",
            "hyperthyroid",
            "weight gain",
            "weight loss",
            "polydipsia",
            "hormone",
        ],
        rationale: "Metabolic, glycemic (HbA1c/glucose), or endocrine/thyroid abnormalities",
    },
    SpecialtyRule {
        specialty: "Nephrology & Urology",
        icd10_hints: &["N39 UTI", "N17-N19 Renal", "N20 Calculi"],
        keywords: &[
            "burning when i pee",
            "burning urination",
            "dysuria",
            "urinary",
            "urination",
            "urine",
            "pee",
            "flank pain",
            "kidney",
            "creatinine",
            "egfr",
            "hematuria",
            "prostate",
        ],
        rationale: "Urinary tract or renal function signs",
    },
    SpecialtyRule {
        specialty: "Dermatology",
        icd10_hints: &["L20 Dermatitis", "L40 Psoriasis"],
        keywords: &[
            "rash",
            "itching",
            "itchy",
            "itch",
            "etching",
            "scalp",
            "sculp",
            "dandruff",
            "flaking",
            "flaky",
            "eczema",
            "psoriasis",
            "mole",
            "skin lesion",
            "skin",
            "hives",
            "acne",
            "melanoma",
            "fungal",
            "ringworm",
            "hair loss",
            "redness",
            "boil",
            "blister",
        ],
        rationale: "Cutaneous rash, scalp, itching, or dermatologic signs",
    },
    SpecialtyRule {
        specialty: "Obstetrics & Gynecology",
        icd10_hints: &["N94 Pelvic", "O09 Pregnancy"],
        keywords: &[
            "pregnant",
            "pregnancy",
            "pelvic pain",
            "menstrual",
            "period",
            "vaginal",
            "ovarian",
            "prenatal",
            "postpartum",
        ],
        rationale: "Gynecologic or obstetric presentation",
    },
    SpecialtyRule {
        specialty: "Orthopedics",
        icd10_hints: &["M54 Dorsalgia", "M17 Knee OA"],
        keywords: &[
            "joint pain",
            "knee pain",
            "knee ache",
            "back pain",
            "fracture",
            "sprain",
            "arthritis",
            "shoulder pain",
            "ankle",
            "hip pain",
        ],
        rationale: "Musculoskeletal, spine, bone, or joint symptoms",
    },
    SpecialtyRule {
        specialty: "Psychiatry",
        icd10_hints: &["F32 Depressive", "F41 Anxiety"],
        keywords: &[
            "anxiety",
            "depression",
            "panic attack",
            "insomnia",
            "sleep disturbance",
            "mood",
            "stress",
            "ptsd",
            "suicidal",
        ],
        rationale: "Behavioral health, mood, anxiety, or sleep symptoms",
    },
    SpecialtyRule {
        specialty: "Infectious Disease",
        icd10_hints: &["R50 Fever", "A49 Infection"],
        keywords: &[
            "fever",
            "chills",
            "infection",
            "wbc",
            "crp",
            "sepsis",
            "cellulitis",
            "malaria",
            "dengue",
        ],
        rationale: "Febrile illness or infectious/inflammatory markers",
    },
];

pub fn evaluate_triage(
    symptom_text: &str,
    age: Option<u8>,
    biological_sex: Option<&str>,
    severity: Option<u8>,
    report_text: Option<&str>,
) -> TriageDecision {
    let mut combined = String::from(symptom_text);
    if let Some(rep) = report_text {
        if !rep.trim().is_empty() {
            combined.push('\n');
            combined.push_str(rep);
        }
    }
    let clauses = split_clauses(&combined);

    let mut matched_red_flags: Vec<String> = Vec::new();
    let mut urgency = UrgencyLevel::Routine;
    let mut boost_emergency_specialty = false;
    let mut cardiac_flag = false;
    let mut neuro_flag = false;
    let mut pulm_flag = false;

    // 1. Acute Cardiac / ACS Red Flag
    let has_chest_symp = any_positive(
        &clauses,
        &[
            "chest pain",
            "chest tightness",
            "chest pressure",
            "crushing chest",
            "squeezing chest",
            "tightness in my chest",
            "pressure in my chest",
        ],
    );
    let has_cardiac_radiation = any_positive(
        &clauses,
        &[
            "left arm",
            "jaw",
            "shoulder",
            "sweating",
            "diaphoresis",
            "shortness of breath",
            "fainting",
            "syncope",
            "crushing",
            "squeezing",
            "nausea",
        ],
    );
    if has_chest_symp && (has_cardiac_radiation || severity.unwrap_or(0) >= 8 || age.unwrap_or(0) >= 50) {
        matched_red_flags.push(
            "Possible acute coronary syndrome (chest pain/tightness with high-risk associated features)"
                .to_string(),
        );
        cardiac_flag = true;
    }

    // 2. Stroke (FAST) Red Flag
    if any_positive(
        &clauses,
        &[
            "facial droop",
            "face drooping",
            "slurred speech",
            "trouble speaking",
            "difficulty speaking",
            "one-sided weakness",
            "arm weakness",
            "sudden weakness",
            "sudden numbness",
            "thunderclap headache",
            "worst headache of my life",
            "sudden vision loss",
        ],
    ) {
        matched_red_flags.push(
            "Possible acute stroke / cerebrovascular emergency (neurological deficit or thunderclap headache)"
                .to_string(),
        );
        neuro_flag = true;
    }

    // 3. Airway / Anaphylaxis / Severe Dyspnea
    if any_positive(
        &clauses,
        &[
            "unable to breathe",
            "cannot breathe",
            "can't breathe",
            "gasping for air",
            "blue lips",
            "cyanosis",
            "throat swelling",
            "tongue swelling",
            "anaphylaxis",
            "severe shortness of breath",
            "choking",
        ],
    ) {
        matched_red_flags.push(
            "Airway compromise, anaphylaxis, or severe respiratory distress".to_string(),
        );
        pulm_flag = true;
    }

    // 4. Hemorrhage / Sepsis / Obstetric Emergency / Seizure
    let has_meningitis_combo = any_positive(&clauses, &["stiff neck", "neck stiffness"])
        && any_positive(&clauses, &["fever", "confusion", "altered mental"]);
    let has_obstetric_hemorrhage = any_positive(&clauses, &["pregnant", "pregnancy"])
        && any_positive(&clauses, &["heavy bleeding", "severe abdominal pain", "vaginal bleeding"]);
    if has_meningitis_combo
        || has_obstetric_hemorrhage
        || any_positive(
            &clauses,
            &[
                "coughing up blood",
                "hemoptysis",
                "vomiting blood",
                "hematemesis",
                "uncontrolled bleeding",
                "loss of consciousness",
                "unresponsive",
                "active seizure",
                "status epilepticus",
            ],
        )
    {
        matched_red_flags.push(
            "Active hemorrhage, systemic emergency, seizure, or obstetric emergency signs"
                .to_string(),
        );
        boost_emergency_specialty = true;
    }

    // 5. Critical Lab/Radiology Report Alerts
    if let Some(rep) = report_text {
        let rep_clauses = split_clauses(rep);
        if any_positive(
            &rep_clauses,
            &[
                "tension pneumothorax",
                "pneumothorax",
                "pulmonary embolism",
                "intracranial hemorrhage",
                "subarachnoid hemorrhage",
                "aortic dissection",
                "stemi",
                "st-elevation",
                "bi-rads 5",
                "birads 5",
                "critical value",
            ],
        ) {
            matched_red_flags.push(
                "Critical diagnostic report finding requiring urgent clinician review"
                    .to_string(),
            );
            boost_emergency_specialty = true;
        }
    }

    // 6. Mental Health Crisis
    if any_positive(
        &clauses,
        &[
            "suicidal",
            "kill myself",
            "end my life",
            "want to die",
            "self-harm",
            "hurt myself",
        ],
    ) {
        matched_red_flags.push(
            "Acute self-harm or suicidal crisis reported — call 999 (Bangladesh National Emergency) or open MedSphere Emergency SOS immediately"
                .to_string(),
        );
        boost_emergency_specialty = true;
    }

    let emergency_triggered = !matched_red_flags.is_empty();
    let emergency_instructions = if emergency_triggered {
        urgency = UrgencyLevel::Emergency;
        Some(
            "URGENT SAFETY NOTICE: Your symptoms or report contain red-flag indicators. \
            Call 999 (Bangladesh National Emergency Service) or open MedSphere Emergency SOS (/app/emergency) immediately, or go to the nearest Emergency Department. \
            If outside Bangladesh, call your local emergency number (999 / 112 / 911). Do not drive yourself if experiencing chest pain, weakness, or breathing trouble."
                .to_string(),
        )
    } else if severity.unwrap_or(0) >= 7
        || any_positive(
            &clauses,
            &[
                "high fever",
                "persistent vomiting",
                "blood in urine",
                "hematuria",
                "breast lump",
                "bi-rads 4",
                "birads 4",
            ],
        )
    {
        urgency = UrgencyLevel::Urgent;
        None
    } else {
        None
    };

    // Deterministic Specialty Scoring
    let mut recs: Vec<SpecialtyRecommendation> = Vec::new();
    for rule in SPECIALTY_RULES {
        let hits: Vec<&str> = rule
            .keywords
            .iter()
            .copied()
            .filter(|kw| has_non_negated_term(&clauses, kw))
            .collect();
        if !hits.is_empty() {
            let mut score = (hits.len() as i32) * 15;
            if rule.specialty == "Cardiology" && cardiac_flag {
                score += 40;
            }
            if rule.specialty == "Neurology" && neuro_flag {
                score += 40;
            }
            if rule.specialty == "Pulmonology" && pulm_flag {
                score += 40;
            }
            if rule.specialty == "Obstetrics & Gynecology"
                && biological_sex
                    .map(|s| s.eq_ignore_ascii_case("female"))
                    .unwrap_or(false)
            {
                score += 5;
            }
            recs.push(SpecialtyRecommendation {
                specialty: rule.specialty.to_string(),
                score,
                reason: format!("{} (matched: {})", rule.rationale, hits.join(", ")),
                icd10_hints: rule.icd10_hints.iter().map(|s| s.to_string()).collect(),
            });
        }
    }

    if emergency_triggered || boost_emergency_specialty {
        recs.push(SpecialtyRecommendation {
            specialty: "Emergency Medicine".to_string(),
            score: 100,
            reason: "Immediate emergency triage due to red-flag criteria".to_string(),
            icd10_hints: vec!["R57-R69 Acute Emergency".to_string()],
        });
    }

    recs.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.specialty.cmp(&b.specialty)));
    if recs.is_empty() {
        recs.push(SpecialtyRecommendation {
            specialty: "Internal Medicine / Primary Care".to_string(),
            score: 10,
            reason: "Initial comprehensive medical evaluation and diagnostic workup".to_string(),
            icd10_hints: vec!["Z00 General Evaluation".to_string()],
        });
    } else if recs.len() < 3 && !recs.iter().any(|r| r.specialty == "Internal Medicine / Primary Care") {
        recs.push(SpecialtyRecommendation {
            specialty: "Internal Medicine / Primary Care".to_string(),
            score: 5,
            reason: "Broad primary care evaluation and specialist coordination".to_string(),
            icd10_hints: vec!["Z00 General Evaluation".to_string()],
        });
    }
    recs.truncate(4);

    TriageDecision {
        urgency,
        emergency_triggered,
        matched_red_flags,
        emergency_instructions,
        recommended_specialties: recs,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emergency_red_flag_fires_on_chest_pain_with_arm_radiation() {
        let dec = evaluate_triage(
            "I have crushing chest tightness spreading to my left arm and shortness of breath.",
            Some(54),
            Some("male"),
            Some(8),
            None,
        );
        assert!(dec.emergency_triggered);
        assert_eq!(dec.urgency, UrgencyLevel::Emergency);
        assert!(!dec.matched_red_flags.is_empty());
        assert_eq!(dec.recommended_specialties[0].specialty, "Emergency Medicine");
        assert!(dec
            .recommended_specialties
            .iter()
            .any(|s| s.specialty == "Cardiology"));
    }

    #[test]
    fn negated_red_flags_do_not_false_trigger() {
        let dec = evaluate_triage(
            "Mild right knee ache after walking for 4 days. No chest pain, no shortness of breath, denies facial droop or slurred speech.",
            Some(32),
            Some("female"),
            Some(3),
            None,
        );
        assert!(
            !dec.emergency_triggered,
            "negated phrases should not trigger emergency: {:?}",
            dec.matched_red_flags
        );
        assert_eq!(dec.urgency, UrgencyLevel::Routine);
        assert_eq!(dec.recommended_specialties[0].specialty, "Orthopedics");
    }

    #[test]
    fn breast_report_routes_to_oncology_and_flags_birads5() {
        let dec = evaluate_triage(
            "Painless breast lump noticed for 2 weeks.",
            Some(46),
            Some("female"),
            Some(2),
            Some("IMPRESSION: Suspicious spiculated mass in upper outer quadrant. BI-RADS 5. Tissue biopsy recommended."),
        );
        assert!(dec.emergency_triggered);
        assert!(dec
            .recommended_specialties
            .iter()
            .any(|s| s.specialty == "Oncology / Breast Surgery"));
    }

    #[test]
    fn scalp_itching_typos_route_to_dermatology() {
        let dec = evaluate_triage(
            "im facing etching in my sculp",
            Some(28),
            Some("male"),
            Some(5),
            None,
        );
        assert!(!dec.emergency_triggered);
        assert_eq!(dec.recommended_specialties[0].specialty, "Dermatology");
    }
}
