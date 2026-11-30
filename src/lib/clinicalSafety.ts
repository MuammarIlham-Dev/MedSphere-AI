import { encodeQrMatrix } from './qrCode';

export type SafetyAlertSeverity = 'high' | 'moderate';
export type SafetyAlertCategory = 'allergy' | 'interaction' | 'contraindication' | 'duplicate';

export interface SafetyAlert {
  id: string;
  severity: SafetyAlertSeverity;
  category: SafetyAlertCategory;
  title: string;
  detail: string;
  medications: string[];
}

export interface MedInput {
  name: string;
  genericName?: string | null;
}

export interface EvaluatePrescriptionSafetyInput {
  allergies?: string[];
  conditions?: string[];
  activeMeds?: Array<string | MedInput>;
  draftedMeds: Array<string | MedInput>;
}

export interface PrescriptionSafetyReport {
  alerts: SafetyAlert[];
  hasHighSeverity: boolean;
  hasModerateSeverity: boolean;
  summary: string;
}

type DrugClassId =
  | 'penicillins'
  | 'cephalosporins'
  | 'nsaids'
  | 'sulfonamides'
  | 'fluoroquinolones'
  | 'macrolides'
  | 'beta_blockers'
  | 'ace_inhibitors'
  | 'anticoagulants'
  | 'potassium_sparing_diuretics'
  | 'theophylline'
  | 'amiodarone'
  | 'statins'
  | 'nitrates'
  | 'pde5_inhibitors'
  | 'metformin'
  | 'arbs'
  | 'opioids'
  | 'benzodiazepines'
  | 'ssris'
  | 'maois'
  | 'lithium'
  | 'digoxin'
  | 'antiplatelets';

interface DrugClassDef {
  id: DrugClassId;
  label: string;
  keywords: string[];
}

const DRUG_CLASSES: readonly DrugClassDef[] = [
  {
    id: 'penicillins',
    label: 'Penicillins',
    keywords: [
      'amoxicillin',
      'ampicillin',
      'piperacillin',
      'penicillin',
      'amoxiclav',
      'co-amoxiclav',
      'augmentin',
      'flucloxacillin',
      'cloxacillin',
      'tazobactam',
    ],
  },
  {
    id: 'cephalosporins',
    label: 'Cephalosporins',
    keywords: [
      'cefixime',
      'ceftriaxone',
      'cephalexin',
      'cefalexin',
      'cefuroxime',
      'cefotaxime',
      'cefazolin',
      'cefpodoxime',
      'cefdinir',
      'cefepime',
      'cefaclor',
      'cephalosporin',
    ],
  },
  {
    id: 'nsaids',
    label: 'NSAIDs',
    keywords: [
      'ibuprofen',
      'naproxen',
      'diclofenac',
      'ketorolac',
      'aspirin',
      'aceclofenac',
      'indomethacin',
      'meloxicam',
      'celecoxib',
      'piroxicam',
      'mefenamic',
      'etoricoxib',
      'nsaid',
    ],
  },
  {
    id: 'sulfonamides',
    label: 'Sulfonamides',
    keywords: [
      'sulfamethoxazole',
      'cotrimoxazole',
      'co-trimoxazole',
      'trimethoprim-sulfamethoxazole',
      'sulfasalazine',
      'sulfadiazine',
      'sulfonamide',
      'sulfa',
    ],
  },
  {
    id: 'fluoroquinolones',
    label: 'Fluoroquinolones',
    keywords: [
      'ciprofloxacin',
      'levofloxacin',
      'moxifloxacin',
      'ofloxacin',
      'norfloxacin',
      'fluoroquinolone',
      'quinolone',
    ],
  },
  {
    id: 'macrolides',
    label: 'Macrolides',
    keywords: [
      'azithromycin',
      'erythromycin',
      'clarithromycin',
      'roxithromycin',
      'macrolide',
    ],
  },
  {
    id: 'beta_blockers',
    label: 'Beta-blockers',
    keywords: [
      'atenolol',
      'metoprolol',
      'propranolol',
      'bisoprolol',
      'carvedilol',
      'nebivolol',
      'labetalol',
      'beta-blocker',
      'beta blocker',
    ],
  },
  {
    id: 'ace_inhibitors',
    label: 'ACE inhibitors',
    keywords: [
      'enalapril',
      'lisinopril',
      'ramipril',
      'captopril',
      'perindopril',
      'ace inhibitor',
      'acei',
    ],
  },
  {
    id: 'anticoagulants',
    label: 'Anticoagulants',
    keywords: [
      'warfarin',
      'rivaroxaban',
      'apixaban',
      'dabigatran',
      'edoxaban',
      'enoxaparin',
      'heparin',
      'anticoagulant',
    ],
  },
  {
    id: 'potassium_sparing_diuretics',
    label: 'Potassium-sparing diuretics',
    keywords: ['spironolactone', 'eplerenone', 'amiloride', 'triamterene', 'potassium-sparing'],
  },
  {
    id: 'theophylline',
    label: 'Theophylline',
    keywords: ['theophylline', 'aminophylline'],
  },
  {
    id: 'amiodarone',
    label: 'Amiodarone',
    keywords: ['amiodarone'],
  },
  {
    id: 'statins',
    label: 'Statins',
    keywords: ['atorvastatin', 'simvastatin', 'rosuvastatin', 'pravastatin', 'lovastatin', 'fluvastatin', 'statin'],
  },
  {
    id: 'nitrates',
    label: 'Nitrates',
    keywords: ['nitroglycerin', 'glyceryl trinitrate', 'isosorbide', 'nitrate'],
  },
  {
    id: 'pde5_inhibitors',
    label: 'PDE5 inhibitors',
    keywords: ['sildenafil', 'tadalafil', 'vardenafil', 'avanafil', 'pde5'],
  },
  {
    id: 'metformin',
    label: 'Metformin',
    keywords: ['metformin'],
  },
  {
    id: 'arbs',
    label: 'ARBs',
    keywords: ['losartan', 'valsartan', 'telmisartan', 'irbesartan', 'candesartan', 'olmesartan', 'arb'],
  },
  {
    id: 'opioids',
    label: 'Opioids',
    keywords: ['morphine', 'tramadol', 'codeine', 'oxycodone', 'hydrocodone', 'fentanyl', 'pethidine', 'opioid'],
  },
  {
    id: 'benzodiazepines',
    label: 'Benzodiazepines',
    keywords: ['diazepam', 'alprazolam', 'lorazepam', 'clonazepam', 'midazolam', 'bromazepam', 'benzodiazepine'],
  },
  {
    id: 'ssris',
    label: 'SSRIs',
    keywords: ['sertraline', 'fluoxetine', 'escitalopram', 'citalopram', 'paroxetine', 'fluvoxamine', 'ssri'],
  },
  {
    id: 'maois',
    label: 'MAOIs',
    keywords: ['phenelzine', 'tranylcypromine', 'isocarboxazid', 'selegiline', 'linezolid', 'maoi'],
  },
  {
    id: 'lithium',
    label: 'Lithium',
    keywords: ['lithium'],
  },
  {
    id: 'digoxin',
    label: 'Digoxin',
    keywords: ['digoxin'],
  },
  {
    id: 'antiplatelets',
    label: 'Antiplatelets',
    keywords: ['clopidogrel', 'ticagrelor', 'prasugrel', 'dipyridamole', 'antiplatelet'],
  },
];

const DUPLICATE_SENSITIVE_CLASSES: ReadonlySet<DrugClassId> = new Set([
  'nsaids',
  'beta_blockers',
  'ace_inhibitors',
  'arbs',
  'statins',
  'anticoagulants',
  'opioids',
  'benzodiazepines',
  'ssris',
]);

interface NormalizedMed {
  label: string;
  text: string;
  classes: DrugClassId[];
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function matchClasses(text: string): DrugClassId[] {
  const norm = normalizeText(text);
  if (!norm) return [];
  const matched: DrugClassId[] = [];
  for (const def of DRUG_CLASSES) {
    if (def.keywords.some((kw) => norm.includes(kw))) {
      matched.push(def.id);
    }
  }
  return matched;
}

function normalizeMed(input: string | MedInput): NormalizedMed | null {
  const rawName = typeof input === 'string' ? input : input.name;
  const generic = typeof input === 'string' ? '' : (input.genericName ?? '');
  const label = rawName.trim() || generic.trim();
  if (!label) return null;
  const combined = normalizeText([rawName, generic].filter(Boolean).join(' '));
  return {
    label,
    text: combined,
    classes: matchClasses(combined),
  };
}

function classLabel(id: DrugClassId): string {
  return DRUG_CLASSES.find((c) => c.id === id)?.label ?? id;
}

function isSevereAllergyNote(allergyText: string): boolean {
  return /(severe|anaphyla|shock|angioedema|stevens|sjs|ten|bronchospasm|laryngeal)/i.test(allergyText);
}

interface InteractionRule {
  id: string;
  classA: DrugClassId;
  classB: DrugClassId;
  severity: SafetyAlertSeverity;
  title: string;
  detail: string;
}

const INTERACTION_RULES: readonly InteractionRule[] = [
  {
    id: 'ddi-anticoagulant-nsaid',
    classA: 'anticoagulants',
    classB: 'nsaids',
    severity: 'high',
    title: 'Major bleeding risk (Anticoagulant + NSAID)',
    detail: 'Concurrent anticoagulant and NSAID therapy markedly increases GI and systemic hemorrhage risk. Avoid combination or add gastroprotection only if strictly necessary.',
  },
  {
    id: 'ddi-nitrate-pde5',
    classA: 'nitrates',
    classB: 'pde5_inhibitors',
    severity: 'high',
    title: 'Severe hypotension contraindication (Nitrate + PDE5 inhibitor)',
    detail: 'Co-administration of organic nitrates and PDE5 inhibitors can trigger life-threatening refractory hypotension.',
  },
  {
    id: 'ddi-acei-k-sparing',
    classA: 'ace_inhibitors',
    classB: 'potassium_sparing_diuretics',
    severity: 'high',
    title: 'Hyperkalemia risk (ACE inhibitor + Potassium-sparing diuretic)',
    detail: 'Combined RAAS blockade and potassium retention increases risk of dangerous hyperkalemia; monitor serum potassium and renal function closely.',
  },
  {
    id: 'ddi-fq-theophylline',
    classA: 'fluoroquinolones',
    classB: 'theophylline',
    severity: 'high',
    title: 'Theophylline toxicity risk (Fluoroquinolone + Theophylline)',
    detail: 'Fluoroquinolones (especially ciprofloxacin) inhibit theophylline metabolism, increasing risk of arrhythmia and seizures.',
  },
  {
    id: 'ddi-fq-amiodarone',
    classA: 'fluoroquinolones',
    classB: 'amiodarone',
    severity: 'high',
    title: 'QTc prolongation / arrhythmia risk (Fluoroquinolone + Amiodarone)',
    detail: 'Additive QTc prolongation increases risk of torsades de pointes ventricular arrhythmia.',
  },
  {
    id: 'ddi-macrolide-statin',
    classA: 'macrolides',
    classB: 'statins',
    severity: 'moderate',
    title: 'Statins myopathy risk (Macrolide + Statin)',
    detail: 'Macrolides can elevate statin exposure via CYP3A4/OATP1B1 inhibition, increasing rhabdomyolysis risk (especially clarithromycin/erythromycin with simvastatin/atorvastatin).',
  },
  {
    id: 'ddi-acei-nsaid',
    classA: 'ace_inhibitors',
    classB: 'nsaids',
    severity: 'moderate',
    title: 'Renal & antihypertensive attenuation (ACE inhibitor + NSAID)',
    detail: 'NSAIDs blunt ACE inhibitor blood-pressure control and increase acute kidney injury risk, particularly in volume-depleted patients.',
  },
  {
    id: 'ddi-anticoagulant-macrolide',
    classA: 'anticoagulants',
    classB: 'macrolides',
    severity: 'moderate',
    title: 'Elevated bleeding exposure (Anticoagulant + Macrolide)',
    detail: 'Macrolides may potentiate warfarin/DOAC levels; monitor INR or signs of bleeding.',
  },
  {
    id: 'ddi-opioid-benzo',
    classA: 'opioids',
    classB: 'benzodiazepines',
    severity: 'high',
    title: 'Fatal respiratory depression risk (Opioid + Benzodiazepine)',
    detail: 'Concurrent opioid and benzodiazepine therapy causes profound CNS sedation, respiratory depression, and overdose risk. Avoid co-prescribing unless no alternative exists.',
  },
  {
    id: 'ddi-ssri-maoi',
    classA: 'ssris',
    classB: 'maois',
    severity: 'high',
    title: 'Serotonin syndrome contraindication (SSRI + MAOI)',
    detail: 'Co-administration of SSRIs and MAOIs (including linezolid) can precipitate fatal serotonin syndrome; observe a strict washout interval.',
  },
  {
    id: 'ddi-lithium-nsaid',
    classA: 'lithium',
    classB: 'nsaids',
    severity: 'high',
    title: 'Lithium toxicity risk (Lithium + NSAID)',
    detail: 'NSAIDs decrease renal lithium clearance and can rapidly elevate serum lithium to toxic concentrations.',
  },
  {
    id: 'ddi-lithium-acei',
    classA: 'lithium',
    classB: 'ace_inhibitors',
    severity: 'high',
    title: 'Lithium accumulation risk (Lithium + ACE inhibitor)',
    detail: 'ACE inhibitors reduce renal lithium excretion; monitor serum lithium levels closely or select an alternative.',
  },
  {
    id: 'ddi-lithium-arb',
    classA: 'lithium',
    classB: 'arbs',
    severity: 'high',
    title: 'Lithium accumulation risk (Lithium + ARB)',
    detail: 'ARBs can reduce renal lithium clearance and precipitate neurotoxicity.',
  },
  {
    id: 'ddi-digoxin-amiodarone',
    classA: 'digoxin',
    classB: 'amiodarone',
    severity: 'high',
    title: 'Digoxin toxicity / bradyarrhythmia risk (Digoxin + Amiodarone)',
    detail: 'Amiodarone inhibits P-glycoprotein and roughly doubles digoxin plasma levels; halve digoxin dose and monitor levels.',
  },
  {
    id: 'ddi-digoxin-macrolide',
    classA: 'digoxin',
    classB: 'macrolides',
    severity: 'moderate',
    title: 'Elevated digoxin exposure (Digoxin + Macrolide)',
    detail: 'Macrolides inhibit P-glycoprotein and gut inactivation of digoxin, increasing risk of digoxin toxicity.',
  },
  {
    id: 'ddi-anticoagulant-antiplatelet',
    classA: 'anticoagulants',
    classB: 'antiplatelets',
    severity: 'high',
    title: 'Major bleeding risk (Anticoagulant + Antiplatelet)',
    detail: 'Combined anticoagulant and antiplatelet therapy substantially elevates major hemorrhage risk; confirm specialist antithrombotic plan.',
  },
  {
    id: 'ddi-acei-arb',
    classA: 'ace_inhibitors',
    classB: 'arbs',
    severity: 'high',
    title: 'Dual RAAS blockade contraindication (ACE inhibitor + ARB)',
    detail: 'Dual RAAS inhibition increases hypotension, hyperkalemia, and acute kidney injury without added cardiovascular benefit.',
  },
];

interface ConditionRule {
  id: string;
  drugClass: DrugClassId;
  conditionPatterns: RegExp[];
  severity: SafetyAlertSeverity;
  title: string;
  detail: string;
}

const CONDITION_RULES: readonly ConditionRule[] = [
  {
    id: 'cond-nsaid-asthma',
    drugClass: 'nsaids',
    conditionPatterns: [/\basthma\b/i, /\baerd\b/i],
    severity: 'high',
    title: 'NSAID sensitivity risk in Asthma',
    detail: 'NSAIDs can precipitate severe bronchospasm in patients with asthma or aspirin-exacerbated respiratory disease.',
  },
  {
    id: 'cond-nsaid-ckd',
    drugClass: 'nsaids',
    conditionPatterns: [/\bckd\b/i, /chronic kidney/i, /renal/i, /kidney disease/i, /nephro/i],
    severity: 'high',
    title: 'Nephrotoxicity contraindication (NSAID + CKD/Renal disease)',
    detail: 'NSAIDs reduce renal prostaglandin perfusion and can precipitate acute-on-chronic kidney injury.',
  },
  {
    id: 'cond-nsaid-ulcer',
    drugClass: 'nsaids',
    conditionPatterns: [/peptic ulcer/i, /\bpud\b/i, /gastric ulcer/i, /duodenal ulcer/i, /gi bleed/i],
    severity: 'high',
    title: 'GI hemorrhage contraindication (NSAID + Peptic ulcer)',
    detail: 'NSAIDs markedly increase risk of recurrent peptic ulceration, bleeding, and perforation.',
  },
  {
    id: 'cond-bb-asthma',
    drugClass: 'beta_blockers',
    conditionPatterns: [/\basthma\b/i, /bronchospas/i],
    severity: 'high',
    title: 'Bronchospasm risk (Beta-blocker + Asthma)',
    detail: 'Beta-blockers (particularly non-selective agents like propranolol) can trigger acute bronchospasm in asthma.',
  },
  {
    id: 'cond-bb-copd',
    drugClass: 'beta_blockers',
    conditionPatterns: [/\bcopd\b/i, /chronic obstructive/i, /emphysema/i],
    severity: 'moderate',
    title: 'Airway caution (Beta-blocker + COPD)',
    detail: 'Use caution in COPD; prefer low-dose cardioselective agents only when clearly indicated and monitor respiratory status.',
  },
  {
    id: 'cond-metformin-severe-renal',
    drugClass: 'metformin',
    conditionPatterns: [/severe renal/i, /renal failure/i, /kidney failure/i, /\besrd\b/i, /stage [45]/i, /dialysis/i, /egfr\s*<\s*30/i],
    severity: 'high',
    title: 'Lactic acidosis contraindication (Metformin + Severe renal disease)',
    detail: 'Metformin is contraindicated in severe renal impairment (eGFR < 30 mL/min/1.73m²) due to fatal lactic acidosis risk.',
  },
  {
    id: 'cond-metformin-ckd',
    drugClass: 'metformin',
    conditionPatterns: [/\bckd\b/i, /chronic kidney/i, /renal impairment/i, /renal insufficiency/i],
    severity: 'moderate',
    title: 'Renal dosing review required (Metformin + CKD)',
    detail: 'Verify current eGFR before prescribing or continuing metformin in chronic kidney disease.',
  },
];

export function evaluatePrescriptionSafety(input: EvaluatePrescriptionSafetyInput): PrescriptionSafetyReport {
  const allergies = (input.allergies ?? []).map((a) => a.trim()).filter(Boolean);
  const conditions = (input.conditions ?? []).map((c) => c.trim()).filter(Boolean);
  const drafted = input.draftedMeds.map(normalizeMed).filter((m): m is NormalizedMed => m !== null);
  const active = (input.activeMeds ?? []).map(normalizeMed).filter((m): m is NormalizedMed => m !== null);

  const alertsMap = new Map<string, SafetyAlert>();
  const addAlert = (alert: SafetyAlert) => {
    if (!alertsMap.has(alert.id)) {
      alertsMap.set(alert.id, alert);
    }
  };

  // 1. Allergy & Drug-Class Cross-Reactivity checks
  for (const med of drafted) {
    for (const rawAllergy of allergies) {
      const allergyNorm = normalizeText(rawAllergy);
      if (allergyNorm.length < 3) continue;
      const allergyClasses = matchClasses(allergyNorm);

      // Direct name/substring allergy match
      const directMatch =
        med.text.includes(allergyNorm) ||
        allergyNorm.split(/[,;/\s]+/).some((tok) => tok.length >= 4 && med.text.includes(tok));

      // Same-class cross-sensitivity match
      const sharedClasses = med.classes.filter((cls) => allergyClasses.includes(cls));

      if (directMatch || sharedClasses.length > 0) {
        const classNote = sharedClasses.length > 0 ? ` (${sharedClasses.map(classLabel).join(', ')})` : '';
        addAlert({
          id: `allergy:${med.label.toLowerCase()}:${allergyNorm}`,
          severity: 'high',
          category: 'allergy',
          title: `Allergy match: ${med.label}${classNote}`,
          detail: `Documented allergy "${rawAllergy}" conflicts with ${med.label} via direct or same-class sensitivity.`,
          medications: [med.label],
        });
        continue;
      }

      // Penicillin <-> Cephalosporin cross-reactivity warning
      if (allergyClasses.includes('penicillins') && med.classes.includes('cephalosporins')) {
        const severe = isSevereAllergyNote(rawAllergy);
        addAlert({
          id: `cross-beta-lactam:${med.label.toLowerCase()}:${allergyNorm}`,
          severity: severe ? 'high' : 'moderate',
          category: 'allergy',
          title: `Beta-lactam cross-reactivity warning (${med.label})`,
          detail: severe
            ? `Patient has a severe penicillin allergy ("${rawAllergy}"). Avoid cephalosporins unless cleared by allergy/immunology specialist.`
            : `Patient has a penicillin allergy ("${rawAllergy}"). Assess reaction history carefully before dispensing cephalosporins.`,
          medications: [med.label],
        });
      }
    }
  }

  // 2. Drug-Drug Interactions (intra-draft & draft vs active meds)
  const pairs: Array<[NormalizedMed, NormalizedMed]> = [];
  for (let i = 0; i < drafted.length; i += 1) {
    for (let j = i + 1; j < drafted.length; j += 1) {
      pairs.push([drafted[i]!, drafted[j]!]);
    }
    for (const act of active) {
      if (normalizeText(act.label) === normalizeText(drafted[i]!.label)) continue;
      pairs.push([drafted[i]!, act]);
    }
  }

  for (const [m1, m2] of pairs) {
    for (const rule of INTERACTION_RULES) {
      const forward = m1.classes.includes(rule.classA) && m2.classes.includes(rule.classB);
      const reverse = m1.classes.includes(rule.classB) && m2.classes.includes(rule.classA);
      if (!forward && !reverse) continue;

      const sortedMeds = [m1.label, m2.label].sort((a, b) => a.localeCompare(b));
      const key = `${rule.id}:${sortedMeds.map((m) => m.toLowerCase()).join('+')}`;
      addAlert({
        id: key,
        severity: rule.severity,
        category: 'interaction',
        title: `${rule.title}: ${sortedMeds.join(' + ')}`,
        detail: rule.detail,
        medications: sortedMeds,
      });
    }
  }

  // 3. Duplicate Therapy checks (intra-draft identical meds or sensitive same-class duplication)
  for (let i = 0; i < drafted.length; i += 1) {
    const m1 = drafted[i]!;
    for (let j = i + 1; j < drafted.length; j += 1) {
      const m2 = drafted[j]!;
      if (normalizeText(m1.label) === normalizeText(m2.label)) {
        addAlert({
          id: `dup:exact:${normalizeText(m1.label)}`,
          severity: 'moderate',
          category: 'duplicate',
          title: `Duplicate medication drafted: ${m1.label}`,
          detail: `${m1.label} appears more than once in the current prescription draft.`,
          medications: [m1.label, m2.label],
        });
        continue;
      }
      const shared = m1.classes.filter((cls) => DUPLICATE_SENSITIVE_CLASSES.has(cls) && m2.classes.includes(cls));
      for (const cls of shared) {
        const sortedMeds = [m1.label, m2.label].sort((a, b) => a.localeCompare(b));
        addAlert({
          id: `dup:${cls}:${sortedMeds.map((m) => m.toLowerCase()).join('+')}`,
          severity: 'moderate',
          category: 'duplicate',
          title: `Duplicate ${classLabel(cls)} therapy: ${sortedMeds.join(' + ')}`,
          detail: `Patient would receive concurrent agents from the ${classLabel(cls)} class; verify whether intentional or therapeutic duplication.`,
          medications: sortedMeds,
        });
      }
    }
    for (const act of active) {
      // Exact same-medication match against active meds represents a routine renewal/refill, not therapeutic duplication.
      if (normalizeText(act.label) === normalizeText(m1.label)) continue;
      const shared = m1.classes.filter((cls) => DUPLICATE_SENSITIVE_CLASSES.has(cls) && act.classes.includes(cls));
      for (const cls of shared) {
        const sortedMeds = [m1.label, act.label].sort((a, b) => a.localeCompare(b));
        addAlert({
          id: `dup:${cls}:${sortedMeds.map((m) => m.toLowerCase()).join('+')}`,
          severity: 'moderate',
          category: 'duplicate',
          title: `Duplicate ${classLabel(cls)} therapy: ${sortedMeds.join(' + ')}`,
          detail: `Patient would receive concurrent agents from the ${classLabel(cls)} class; verify whether intentional or therapeutic duplication.`,
          medications: sortedMeds,
        });
      }
    }
  }

  // 4. Drug-Condition Contraindications
  for (const med of drafted) {
    for (const cond of conditions) {
      // Check severe renal before general CKD per drug so we don't emit redundant lower alert for same drug+cond
      const matchedRulesForPair = CONDITION_RULES.filter(
        (r) => med.classes.includes(r.drugClass) && r.conditionPatterns.some((rx) => rx.test(cond)),
      );
      const hasHighForPair = matchedRulesForPair.some((r) => r.severity === 'high');
      for (const rule of matchedRulesForPair) {
        if (rule.id === 'cond-metformin-ckd' && hasHighForPair) continue;
        addAlert({
          id: `${rule.id}:${med.label.toLowerCase()}:${cond.toLowerCase()}`,
          severity: rule.severity,
          category: 'contraindication',
          title: `${rule.title} (${med.label})`,
          detail: `${rule.detail} Documented condition: "${cond}".`,
          medications: [med.label],
        });
      }
    }
  }

  const alerts = Array.from(alertsMap.values()).sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  const highCount = alerts.filter((a) => a.severity === 'high').length;
  const modCount = alerts.filter((a) => a.severity === 'moderate').length;
  const summary =
    alerts.length === 0
      ? 'No clinical safety alerts detected across allergies, interactions, or conditions.'
      : `${highCount} high-severity and ${modCount} moderate-severity clinical alert${alerts.length === 1 ? '' : 's'} detected.`;

  return {
    alerts,
    hasHighSeverity: highCount > 0,
    hasModerateSeverity: modCount > 0,
    summary,
  };
}

export function escapeHtml(value: unknown): string {
  const str = String(value ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\//g, '&#x2F;');
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function buildRxVerificationCode(rxId: string, patientDhi?: string | null): string {
  const rxClean = (rxId || 'UNKNOWN').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const dhiClean = (patientDhi || 'ANON').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const rxPart = (rxClean.slice(0, 6) || 'RX0000').padEnd(6, '0');
  const dhiSuffix = (dhiClean.slice(-4) || '0000').padStart(4, '0');
  const checksum = fnv1a32(`${rxClean}:${dhiClean}:MEDSPHERE`).toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
  return `MSRX-${rxPart}-${dhiSuffix}-${checksum}`;
}

export function buildVerificationMatrix(code: string): boolean[][] {
  return encodeQrMatrix(code || 'MEDSPHERE');
}

export interface PrintablePrescriptionItem {
  name: string;
  dosage: string;
  frequency: string;
  durationDays: number;
  instructions?: string | null;
}

export interface PrintablePrescriptionInput {
  rxId: string;
  patientName: string;
  patientDhi?: string | null;
  doctorName?: string | null;
  doctorSpecialty?: string | null;
  issuedAt: string;
  status?: string | null;
  notes?: string | null;
  receiptCode?: string | null;
  dispensedTotal?: number | null;
  isPartial?: boolean;
  items: PrintablePrescriptionItem[];
}

const PRINT_STYLES = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 0; padding: 24px; color: #0f172a; background: #ffffff; }
  .sheet { max-width: 760px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 14px; padding: 24px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #0e7490; padding-bottom: 16px; }
  .brand { font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #0e7490; }
  h1 { margin: 4px 0; font-size: 22px; }
  .meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 18px; margin: 16px 0; padding: 14px; background: #f8fafc; border-radius: 10px; font-size: 13px; }
  .label { font-size: 11px; text-transform: uppercase; color: #64748b; display: block; }
  table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 13px; }
  th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; color: #475569; background: #f8fafc; }
  .notes { margin-top: 16px; padding: 12px; border-radius: 8px; background: #fffbeb; border: 1px solid #fde68a; font-size: 13px; }
  .qr-box { text-align: center; }
  .code { margin-top: 6px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #0f172a; }
  .actions { margin-top: 20px; display: flex; justify-content: flex-end; gap: 10px; }
  .btn { border: 0; border-radius: 8px; padding: 10px 16px; font-weight: 600; cursor: pointer; background: #0e7490; color: #ffffff; }
  @media print { body { padding: 0; } .sheet { border: 0; } .actions { display: none; } }
`;

export function buildPrescriptionPrintHtml(input: PrintablePrescriptionInput): string {
  const code = buildRxVerificationCode(input.rxId, input.patientDhi);
  const matrix = buildVerificationMatrix(code);
  const modSize = 4;
  const quiet = 16;
  const viewSize = matrix.length * modSize + quiet * 2;
  const qrRects = matrix
    .flatMap((row, r) =>
      row.map((on, c) =>
        on ? `<rect x="${c * modSize + quiet}" y="${r * modSize + quiet}" width="${modSize}" height="${modSize}" fill="#0f172a" />` : '',
      ),
    )
    .join('');

  const itemRows = input.items.length
    ? input.items
        .map(
          (item) => `
          <tr>
            <td><strong>${escapeHtml(item.name)}</strong></td>
            <td>${escapeHtml(item.dosage)}</td>
            <td>${escapeHtml(item.frequency)}</td>
            <td>${escapeHtml(String(item.durationDays))} days</td>
            <td>${escapeHtml(item.instructions ?? 'As directed')}</td>
          </tr>`,
        )
        .join('')
    : '<tr><td colspan="5">No medication items listed.</td></tr>';

  const receiptHtml = input.receiptCode
    ? `<div><span class="label">Dispense Receipt</span><strong>${escapeHtml(input.receiptCode)}</strong>${
        input.isPartial ? ' (Partial)' : ''
      }${input.dispensedTotal != null ? ` · ৳${escapeHtml(Number(input.dispensedTotal).toFixed(2))}` : ''}</div>`
    : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Prescription · ${escapeHtml(code)}</title>
    <style>${PRINT_STYLES}</style>
  </head>
  <body>
    <main class="sheet">
      <div class="header">
        <div>
          <div class="brand">MedSphere AI · Verified Clinical Prescription</div>
          <h1>Electronic Prescription</h1>
          <div style="font-size:13px;color:#475569;">Issued: ${escapeHtml(input.issuedAt)}${
            input.status ? ` · Status: ${escapeHtml(input.status)}` : ''
          }</div>
        </div>
        <div class="qr-box">
          <svg width="104" height="104" viewBox="0 0 ${viewSize} ${viewSize}" role="img" aria-label="Prescription Verification Matrix ${escapeHtml(code)}">
            <rect width="${viewSize}" height="${viewSize}" fill="#ffffff" stroke="#cbd5e1" />
            ${qrRects}
          </svg>
          <div class="code">${escapeHtml(code)}</div>
        </div>
      </div>
      <div class="meta">
        <div><span class="label">Patient</span><strong>${escapeHtml(input.patientName)}</strong></div>
        <div><span class="label">Digital Health ID</span><strong>${escapeHtml(input.patientDhi ?? '—')}</strong></div>
        <div><span class="label">Prescriber</span><strong>${escapeHtml(input.doctorName ? `Dr. ${input.doctorName}` : 'Verified Clinician')}</strong></div>
        <div><span class="label">Specialty</span><strong>${escapeHtml(input.doctorSpecialty ?? 'Clinical Care')}</strong></div>
        ${receiptHtml}
      </div>
      <table>
        <thead>
          <tr>
            <th>Medicine</th>
            <th>Dosage</th>
            <th>Frequency</th>
            <th>Duration</th>
            <th>Instructions</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
      </table>
      ${input.notes ? `<div class="notes"><span class="label">Clinical Notes</span>${escapeHtml(input.notes)}</div>` : ''}
    </main>
  </body>
</html>`;
}

export function openPrintablePrescriptionWindow(input: PrintablePrescriptionInput): boolean {
  if (typeof window === 'undefined') return false;
  const popup = window.open('', '_blank', 'width=840,height=920');
  if (!popup) return false;
  try {
    popup.opener = null;
  } catch {
    // Ignore read-only opener implementations in restricted environments.
  }

  const doc = popup.document;
  if (!doc) return false;

  const code = buildRxVerificationCode(input.rxId, input.patientDhi);
  const matrix = buildVerificationMatrix(code);

  doc.title = `Prescription · ${code}`;

  if (doc.head) {
    doc.head.replaceChildren();
    const metaCharset = doc.createElement('meta');
    metaCharset.setAttribute('charset', 'UTF-8');
    const style = doc.createElement('style');
    style.textContent = PRINT_STYLES;
    doc.head.append(metaCharset, style);
  }

  const sheet = doc.createElement('main');
  sheet.className = 'sheet';

  const header = doc.createElement('div');
  header.className = 'header';

  const titleWrap = doc.createElement('div');
  const brand = doc.createElement('div');
  brand.className = 'brand';
  brand.textContent = 'MedSphere AI · Verified Clinical Prescription';
  const h1 = doc.createElement('h1');
  h1.textContent = 'Electronic Prescription';
  const issuedLine = doc.createElement('div');
  issuedLine.style.fontSize = '13px';
  issuedLine.style.color = '#475569';
  issuedLine.textContent = `Issued: ${input.issuedAt}${input.status ? ` · Status: ${input.status}` : ''}`;
  titleWrap.append(brand, h1, issuedLine);

  const modSize = 4;
  const quiet = 16;
  const viewSize = matrix.length * modSize + quiet * 2;
  const qrBox = doc.createElement('div');
  qrBox.className = 'qr-box';
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(svgNs, 'svg');
  svg.setAttribute('width', '104');
  svg.setAttribute('height', '104');
  svg.setAttribute('viewBox', `0 0 ${viewSize} ${viewSize}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Prescription Verification Matrix ${code}`);
  const bgRect = doc.createElementNS(svgNs, 'rect');
  bgRect.setAttribute('width', String(viewSize));
  bgRect.setAttribute('height', String(viewSize));
  bgRect.setAttribute('fill', '#ffffff');
  bgRect.setAttribute('stroke', '#cbd5e1');
  svg.appendChild(bgRect);
  matrix.forEach((row, r) => {
    row.forEach((on, c) => {
      if (!on) return;
      const cell = doc.createElementNS(svgNs, 'rect');
      cell.setAttribute('x', String(c * modSize + quiet));
      cell.setAttribute('y', String(r * modSize + quiet));
      cell.setAttribute('width', String(modSize));
      cell.setAttribute('height', String(modSize));
      cell.setAttribute('fill', '#0f172a');
      svg.appendChild(cell);
    });
  });
  const codeLabel = doc.createElement('div');
  codeLabel.className = 'code';
  codeLabel.textContent = code;
  qrBox.append(svg, codeLabel);
  header.append(titleWrap, qrBox);

  const meta = doc.createElement('div');
  meta.className = 'meta';
  const addMeta = (labelText: string, valueText: string) => {
    const box = doc.createElement('div');
    const lbl = doc.createElement('span');
    lbl.className = 'label';
    lbl.textContent = labelText;
    const val = doc.createElement('strong');
    val.textContent = valueText;
    box.append(lbl, val);
    meta.appendChild(box);
  };
  addMeta('Patient', input.patientName);
  addMeta('Digital Health ID', input.patientDhi ?? '—');
  addMeta('Prescriber', input.doctorName ? `Dr. ${input.doctorName}` : 'Verified Clinician');
  addMeta('Specialty', input.doctorSpecialty ?? 'Clinical Care');
  if (input.receiptCode) {
    const totalSuffix = input.dispensedTotal != null ? ` · ৳${Number(input.dispensedTotal).toFixed(2)}` : '';
    addMeta('Dispense Receipt', `${input.receiptCode}${input.isPartial ? ' (Partial)' : ''}${totalSuffix}`);
  }

  const table = doc.createElement('table');
  const thead = doc.createElement('thead');
  const headRow = doc.createElement('tr');
  for (const col of ['Medicine', 'Dosage', 'Frequency', 'Duration', 'Instructions']) {
    const th = doc.createElement('th');
    th.textContent = col;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  const tbody = doc.createElement('tbody');
  if (input.items.length === 0) {
    const emptyRow = doc.createElement('tr');
    const td = doc.createElement('td');
    td.colSpan = 5;
    td.textContent = 'No medication items listed.';
    emptyRow.appendChild(td);
    tbody.appendChild(emptyRow);
  } else {
    for (const item of input.items) {
      const tr = doc.createElement('tr');
      const cells = [
        item.name,
        item.dosage,
        item.frequency,
        `${item.durationDays} days`,
        item.instructions ?? 'As directed',
      ];
      cells.forEach((cellText, idx) => {
        const td = doc.createElement('td');
        if (idx === 0) {
          const strong = doc.createElement('strong');
          strong.textContent = cellText;
          td.appendChild(strong);
        } else {
          td.textContent = cellText;
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
  }
  table.append(thead, tbody);

  sheet.append(header, meta, table);

  if (input.notes) {
    const notesBox = doc.createElement('div');
    notesBox.className = 'notes';
    const notesLabel = doc.createElement('span');
    notesLabel.className = 'label';
    notesLabel.textContent = 'Clinical Notes';
    const notesText = doc.createElement('div');
    notesText.textContent = input.notes;
    notesBox.append(notesLabel, notesText);
    sheet.appendChild(notesBox);
  }

  const actions = doc.createElement('div');
  actions.className = 'actions';
  const printBtn = doc.createElement('button');
  printBtn.type = 'button';
  printBtn.className = 'btn';
  printBtn.textContent = 'Print / Save PDF';
  printBtn.addEventListener('click', () => popup.print());
  actions.appendChild(printBtn);
  sheet.appendChild(actions);

  doc.body.replaceChildren(sheet);
  popup.focus();
  popup.print?.();
  return true;
}
