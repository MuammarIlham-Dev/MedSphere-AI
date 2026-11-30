/**
 * HIPAA & Data Privacy Compliant Logger for MedSphere AI.
 * Redacts sensitive Personally Identifiable Information (PII) and
 * Protected Health Information (PHI) before logging or telemetry.
 */

const PHI_PATTERNS = [
  // Database connection URLs with credentials (must run before email matching so user:pass@host isn't split)
  { regex: /postgres(?:ql)?:\/\/[^:\s"']+:[^@\s"']+@[^\s"']+/gi, replacement: 'postgresql://[REDACTED_USER]:[REDACTED_PW]@[REDACTED_HOST]' },
  // JWTs / Bearer tokens (must run before phone matching so token digits aren't matched as phone numbers)
  { regex: /Bearer\s+[A-Za-z0-9-_=]+\.[A-Za-z0-9-_=]+\.?[A-Za-z0-9-_.+/=]*/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
  // Digital Health ID (MSH-XXXXXXXXXX)
  { regex: /MSH-[A-Z0-9]{8,12}/gi, replacement: '[REDACTED_HEALTH_ID]' },
  // Emails
  { regex: /[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+/g, replacement: '[REDACTED_EMAIL]' },
  // Phone numbers (Bangladesh mobile/landline and international E.164 / dashed numbers)
  { regex: /(?:\+?8801[3-9]\d{8}|01[3-9]\d{2}[-.\s]?\d{6}|(?:\+?[0-9]{1,3}[-.\s]?)?(?:\([0-9]{3}\)|[0-9]{3})[-.\s]?[0-9]{3,4}[-.\s]?[0-9]{4})\b/g, replacement: '[REDACTED_PHONE]' },
];

export function sanitize(data: unknown): unknown {
  if (typeof data === 'string') {
    let sanitized = data;
    for (const { regex, replacement } of PHI_PATTERNS) {
      sanitized = sanitized.replace(regex, replacement);
    }
    return sanitized;
  }

  if (Array.isArray(data)) {
    return data.map(sanitize);
  }

  if (data !== null && typeof data === 'object') {
    if (data instanceof Error) {
      return {
        name: data.name,
        message: sanitize(data.message),
        stack: sanitize(data.stack ?? ''),
      };
    }

    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(data)) {
      // Sensitive object key scrubbing
      if (/password|secret|token|apikey|authorization|dob|national_id/i.test(key)) {
        cleaned[key] = '[REDACTED]';
      } else {
        cleaned[key] = sanitize(val);
      }
    }
    return cleaned;
  }

  return data;
}

export const logger = {
  info: (message: string, ...meta: unknown[]) => {
    if (import.meta.env.DEV) {
      console.info(`[MedSphere] ${message}`, ...meta.map(sanitize));
    }
  },

  warn: (message: string, ...meta: unknown[]) => {
    console.warn(`[MedSphere] ${message}`, ...meta.map(sanitize));
  },

  error: (message: string, error?: unknown, ...meta: unknown[]) => {
    const sanitizedError = error ? sanitize(error) : undefined;
    console.error(`[MedSphere ERROR] ${message}`, sanitizedError, ...meta.map(sanitize));
    // Pluggable hook for external APM (e.g., Sentry, OpenTelemetry)
    const telemetryWindow = typeof window !== 'undefined'
      ? (window as Window & {
          __MEDSPHERE_TELEMETRY__?: { captureException?: (error: unknown) => void };
        })
      : null;
    if (telemetryWindow?.__MEDSPHERE_TELEMETRY__) {
      telemetryWindow.__MEDSPHERE_TELEMETRY__.captureException?.(sanitizedError);
    }
  },
};
