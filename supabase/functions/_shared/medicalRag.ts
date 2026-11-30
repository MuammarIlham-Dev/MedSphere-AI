const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.aws.internal',
  '0.0.0.0',
]);

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const ALLOWED_REPORT_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.bmp',
  '.tiff',
  '.tif',
]);

export const MAX_REPORT_UPLOAD_BYTES = 20 * 1024 * 1024;

export function validateAegisBaseUrl(rawUrl: string | undefined | null, allowLocalHttp = false): string | null {
  const trimmed = (rawUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(hostname) || hostname.startsWith('169.254.')) {
    return null;
  }

  if (parsed.protocol === 'https:') {
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  }

  if (parsed.protocol === 'http:' && allowLocalHttp && LOCAL_HOSTS.has(hostname)) {
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  }

  return null;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

const SPECIALTY_MAP: Record<string, string[]> = {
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
  'internal medicine / primary care': ['Medicine', 'Internal', 'General', 'Pediatrics'],
};

export function mapAegisSpecialtyToMedsphereTerms(specialty: string | null | undefined): string[] {
  const norm = (specialty ?? '').trim().toLowerCase();
  if (!norm) return [];
  const exact = SPECIALTY_MAP[norm];
  if (exact) return exact;

  for (const [key, terms] of Object.entries(SPECIALTY_MAP)) {
    if (norm.includes(key) || key.includes(norm)) {
      return terms;
    }
  }

  const tokens = norm
    .split(/[/,&]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 3);
  return tokens.length > 0 ? tokens : [specialty!.trim()];
}

export function validateReportUploadMeta(
  filename: string | null | undefined,
  sizeBytes: number,
): { ok: true; sanitizedName: string } | { ok: false; error: string } {
  const cleaned = (filename ?? '').trim().replace(/^.*[/\\]/, '');
  if (!cleaned) {
    return { ok: false, error: 'Report filename is required.' };
  }
  if (sizeBytes <= 0) {
    return { ok: false, error: 'Uploaded report file is empty.' };
  }
  if (sizeBytes > MAX_REPORT_UPLOAD_BYTES) {
    return { ok: false, error: 'Uploaded report exceeds the 20 MB limit.' };
  }
  const dotIdx = cleaned.lastIndexOf('.');
  const ext = dotIdx >= 0 ? cleaned.slice(dotIdx).toLowerCase() : '';
  if (!ALLOWED_REPORT_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: 'Unsupported file format. Upload written lab/radiology reports as PDF, PNG, JPG, BMP, or TIFF.',
    };
  }
  return { ok: true, sanitizedName: cleaned.replace(/[^a-zA-Z0-9._-]/g, '_') };
}
