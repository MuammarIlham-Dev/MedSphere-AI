import { describe, it, expect } from 'vitest';
import {
  mapTriageSpecialtyToDirectoryTerms,
  pickPrimaryDirectorySpecialty,
} from './medicalSpecialtyMap';

describe('medicalSpecialtyMap', () => {
  it('maps canonical AegisRAG specialties to MedSphere directory terms', () => {
    expect(mapTriageSpecialtyToDirectoryTerms('Cardiology')).toEqual(['Cardiology']);
    expect(mapTriageSpecialtyToDirectoryTerms('Endocrinology')).toEqual(['Endocrinology']);
    expect(mapTriageSpecialtyToDirectoryTerms('Nephrology & Urology')).toEqual(['Nephrology', 'Urology']);
    expect(mapTriageSpecialtyToDirectoryTerms('Oncology / Breast Surgery')).toEqual(['Oncology', 'Surgery']);
    expect(mapTriageSpecialtyToDirectoryTerms('Internal Medicine / Primary Care')).toEqual([
      'Medicine',
      'Internal',
      'General',
      'Family',
    ]);
    expect(mapTriageSpecialtyToDirectoryTerms('Pediatrics')).toEqual(['Pediatrics']);
  });

  it('handles partial matches, custom tokens, and blank input gracefully', () => {
    expect(mapTriageSpecialtyToDirectoryTerms('')).toEqual([]);
    expect(mapTriageSpecialtyToDirectoryTerms(null)).toEqual([]);
    expect(mapTriageSpecialtyToDirectoryTerms('Gynecology')).toEqual(['Gynecology', 'Obstetrics']);
    expect(mapTriageSpecialtyToDirectoryTerms('Ophthalmology / Retina')).toEqual(['ophthalmology', 'retina']);
  });

  it('prefers the top non-emergency specialist when routing to HospitalDirectory', () => {
    expect(
      pickPrimaryDirectorySpecialty([
        { specialty: 'Emergency Medicine', score: 100 },
        { specialty: 'Cardiology', score: 85 },
      ]),
    ).toBe('Cardiology');

    expect(pickPrimaryDirectorySpecialty([{ specialty: 'Emergency Medicine', score: 100 }])).toBe('Emergency');
    expect(pickPrimaryDirectorySpecialty([])).toBe('Medicine');
  });
});
