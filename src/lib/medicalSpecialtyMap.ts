export interface SpecialtyRecommendationInput {
  specialty: string;
  score?: number;
}

const CANONICAL_SPECIALTY_TERMS: Record<string, string[]> = {
  cardiology: ['Cardiology'],
  pulmonology: ['Pulmonology', 'Respiratory'],
  neurology: ['Neurology'],
  gastroenterology: ['Gastroenterology'],
  'oncology / breast surgery': ['Oncology', 'Surgery'],
  endocrinology: ['Endocrinology'],
  'nephrology & urology': ['Nephrology', 'Urology'],
  dermatology: ['Dermatology'],
  'obstetrics & gynecology': ['Gynecology', 'Obstetrics'],
  orthopedics: ['Orthopedics'],
  psychiatry: ['Psychiatry'],
  'infectious disease': ['Infectious', 'Medicine'],
  'emergency medicine': ['Emergency', 'Medicine'],
  'internal medicine / primary care': ['Medicine', 'Internal', 'General', 'Family'],
  pediatrics: ['Pediatrics'],
};

/**
 * Maps AegisRAG's canonical specialty labels into MedSphere `doctor_directory`
 * search terms using safe substring/token matching.
 */
export function mapTriageSpecialtyToDirectoryTerms(specialty: string | null | undefined): string[] {
  const norm = (specialty ?? '').trim().toLowerCase();
  if (!norm) return [];

  const exact = CANONICAL_SPECIALTY_TERMS[norm];
  if (exact) return [...exact];

  for (const [key, terms] of Object.entries(CANONICAL_SPECIALTY_TERMS)) {
    if (norm.includes(key) || key.includes(norm)) {
      return [...terms];
    }
  }

  const tokens = norm
    .split(/[/,&]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 3);
  return tokens.length > 0 ? tokens : [specialty!.trim()];
}

/**
 * Selects the best MedSphere directory filter term from ranked triage specialties,
 * preferring the highest-scoring non-Emergency specialist when available.
 */
export function pickPrimaryDirectorySpecialty(
  specialties: ReadonlyArray<SpecialtyRecommendationInput>,
): string {
  if (!specialties.length) return 'Medicine';
  const nonEmergency = specialties.find(
    (s) => !s.specialty.toLowerCase().includes('emergency medicine'),
  );
  const chosen = nonEmergency ?? specialties[0]!;
  return mapTriageSpecialtyToDirectoryTerms(chosen.specialty)[0] ?? chosen.specialty;
}
