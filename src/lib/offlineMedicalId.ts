export const OFFLINE_MEDICAL_ID_STORAGE_KEY = 'medsphere_offline_medical_id_v1';

export interface OfflineEmergencyContact {
  name: string;
  phone: string;
  relation: string;
}

export interface OfflineMedicalIdSnapshot {
  digital_health_id: string;
  full_name: string;
  blood_group: string | null;
  allergies: string[];
  chronic_conditions: string[];
  emergency_contacts: OfflineEmergencyContact[];
  updated_at: string;
}

function cleanStringList(input: unknown, maxItems = 25): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

function cleanContacts(input: unknown): OfflineEmergencyContact[] {
  if (!Array.isArray(input)) return [];
  const results: OfflineEmergencyContact[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const phone = typeof obj.phone === 'string' ? obj.phone.trim() : '';
    const relation = typeof obj.relation === 'string' ? obj.relation.trim() : '';
    if (!name || !phone) continue;
    results.push({ name, phone, relation: relation || 'ICE Contact' });
    if (results.length >= 10) break;
  }
  return results;
}

export function sanitizeOfflineMedicalIdInput(
  input: Omit<OfflineMedicalIdSnapshot, 'updated_at'> & { updated_at?: string },
): OfflineMedicalIdSnapshot {
  return {
    digital_health_id: String(input.digital_health_id ?? '').trim() || 'UNASSIGNED',
    full_name: String(input.full_name ?? '').trim() || 'MedSphere Citizen',
    blood_group: typeof input.blood_group === 'string' && input.blood_group.trim() ? input.blood_group.trim() : null,
    allergies: cleanStringList(input.allergies),
    chronic_conditions: cleanStringList(input.chronic_conditions),
    emergency_contacts: cleanContacts(input.emergency_contacts),
    updated_at: input.updated_at || new Date().toISOString(),
  };
}

export function saveOfflineMedicalId(
  input: Omit<OfflineMedicalIdSnapshot, 'updated_at'> & { updated_at?: string },
): OfflineMedicalIdSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  const snapshot = sanitizeOfflineMedicalIdInput(input);
  try {
    window.localStorage.setItem(OFFLINE_MEDICAL_ID_STORAGE_KEY, JSON.stringify(snapshot));
    return snapshot;
  } catch {
    return null;
  }
}

export function loadOfflineMedicalId(): OfflineMedicalIdSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(OFFLINE_MEDICAL_ID_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.full_name !== 'string' && typeof obj.digital_health_id !== 'string') return null;
    return sanitizeOfflineMedicalIdInput({
      digital_health_id: typeof obj.digital_health_id === 'string' ? obj.digital_health_id : '',
      full_name: typeof obj.full_name === 'string' ? obj.full_name : '',
      blood_group: typeof obj.blood_group === 'string' ? obj.blood_group : null,
      allergies: Array.isArray(obj.allergies) ? (obj.allergies as string[]) : [],
      chronic_conditions: Array.isArray(obj.chronic_conditions) ? (obj.chronic_conditions as string[]) : [],
      emergency_contacts: Array.isArray(obj.emergency_contacts)
        ? (obj.emergency_contacts as OfflineEmergencyContact[])
        : [],
      updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : new Date().toISOString(),
    });
  } catch {
    return null;
  }
}

export function clearOfflineMedicalId(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(OFFLINE_MEDICAL_ID_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors in restricted environments.
  }
}
