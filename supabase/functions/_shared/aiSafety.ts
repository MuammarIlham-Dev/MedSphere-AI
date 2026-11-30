const UUID_REGEX = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ISO_TS_REGEX = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})\b/g;

export function redactPii(text: string): string {
  const preserved: string[] = [];
  const hold = (match: string): string => {
    const idx = preserved.length;
    preserved.push(match);
    return `__MS_HOLD_${idx}__`;
  };

  let out = text.replace(UUID_REGEX, hold).replace(ISO_TS_REGEX, hold);

  out = out
    .replace(/MSH-[A-Z0-9]{8,12}/gi, '[REDACTED_DHI]')
    .replace(/[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+/g, '[REDACTED_EMAIL]')
    .replace(
      /(?<![a-zA-Z0-9])(?:\+?8801[3-9]\d{8}|01[3-9]\d{2}[-.\s]?\d{6}|(?:\+\d{1,3}[-.\s]?)(?:\(\d{2,4}\)|\d{2,4})[-.\s]?\d{3,4}[-.\s]?\d{3,4}|\(\d{3}\)[-.\s]?\d{3}[-.\s]?\d{4}|\d{3}[-.\s]\d{3}[-.\s]\d{4})(?![a-zA-Z0-9])/g,
      '[REDACTED_PHONE]',
    )
    .replace(/(?<![a-zA-Z0-9-])\d{10,17}(?![a-zA-Z0-9-])/g, '[REDACTED_NID]');

  return out.replace(/__MS_HOLD_(\d+)__/g, (_m, idxText: string) => preserved[Number(idxText)] ?? '');
}

export function redactPayloadPii(value: unknown): unknown {
  if (typeof value === 'string') return redactPii(value);
  if (Array.isArray(value)) return value.map(redactPayloadPii);
  if (value !== null && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      clean[k] = redactPayloadPii(v);
    }
    return clean;
  }
  return value;
}

const VALID_CONFIDENCE = new Set(['High', 'Medium', 'Low']);

export function isValidAiResponseShape(task: string, parsed: unknown): boolean {
  if (task === 'research_insights') {
    return (
      Array.isArray(parsed) &&
      parsed.every(
        (item) =>
          item !== null &&
          typeof item === 'object' &&
          !Array.isArray(item) &&
          typeof (item as Record<string, unknown>).title === 'string' &&
          typeof (item as Record<string, unknown>).summary === 'string',
      )
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return false;
  }
  const obj = parsed as Record<string, unknown>;
  switch (task) {
    case 'symptom_check':
      return (
        typeof obj.guidance === 'string' &&
        obj.guidance.trim().length > 0 &&
        typeof obj.confidence === 'string' &&
        VALID_CONFIDENCE.has(obj.confidence) &&
        typeof obj.disclaimer === 'boolean'
      );
    case 'summarize_timeline':
      return typeof obj.summary === 'string' && obj.summary.trim().length > 0;
    case 'forecast_demand':
      return (
        typeof obj.forecast === 'string' &&
        obj.forecast.trim().length > 0 &&
        typeof obj.confidence === 'string' &&
        VALID_CONFIDENCE.has(obj.confidence)
      );
    case 'draft_soap_note':
      return (
        typeof obj.subjective === 'string' &&
        typeof obj.objective === 'string' &&
        typeof obj.assessment === 'string' &&
        typeof obj.care_plan === 'string'
      );
    case 'extract_report_summary':
      return typeof obj.summary === 'string' && typeof obj.disclaimer === 'string';
    default:
      return false;
  }
}
