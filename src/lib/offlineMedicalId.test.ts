import { describe, it, expect, beforeEach } from 'vitest';
import {
  clearOfflineMedicalId,
  loadOfflineMedicalId,
  OFFLINE_MEDICAL_ID_STORAGE_KEY,
  saveOfflineMedicalId,
} from './offlineMedicalId';

describe('offlineMedicalId', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('saves, sanitizes, loads, and clears non-secret Medical ID snapshot', () => {
    const saved = saveOfflineMedicalId({
      digital_health_id: ' MSH-11223344 ',
      full_name: ' Nadia Rahman ',
      blood_group: ' O+ ',
      allergies: [' Penicillin ', '', 'Peanuts'],
      chronic_conditions: ['Asthma'],
      emergency_contacts: [
        { name: 'Karim', phone: '+8801711000000', relation: 'Spouse' },
        { name: '', phone: '017', relation: 'Invalid' },
      ],
    });

    expect(saved).not.toBeNull();
    expect(saved?.digital_health_id).toBe('MSH-11223344');
    expect(saved?.allergies).toEqual(['Penicillin', 'Peanuts']);
    expect(saved?.emergency_contacts).toEqual([{ name: 'Karim', phone: '+8801711000000', relation: 'Spouse' }]);

    const loaded = loadOfflineMedicalId();
    expect(loaded?.full_name).toBe('Nadia Rahman');
    expect(loaded?.blood_group).toBe('O+');

    clearOfflineMedicalId();
    expect(localStorage.getItem(OFFLINE_MEDICAL_ID_STORAGE_KEY)).toBeNull();
    expect(loadOfflineMedicalId()).toBeNull();
  });

  it('handles corrupted localStorage payloads gracefully', () => {
    localStorage.setItem(OFFLINE_MEDICAL_ID_STORAGE_KEY, '{not-json');
    expect(loadOfflineMedicalId()).toBeNull();
  });
});
