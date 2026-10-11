/**
 * HIPAA & Data Privacy Compliant Logger for MedSphere AI.
 * Redacts sensitive Personally Identifiable Information (PII) and
 * Protected Health Information (PHI) before logging or telemetry.
 */

const PHI_PATTERNS = [
  // Emails
  { regex: /[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+/g, replacement: '[REDACTED_EMAIL]' },
  // Phone numbers (e.g. +8801..., 01...)
  { regex: /(\+?[0-9]{1,3}[-.\s]?)?(\(?[0-9]{3}\)?[-.\s]?)?[0-9]{3,4}[-.\s]?[0-9]{4}/g, replacement: '[REDACTED_PHONE]' },
  // Digital Health ID (MSH-XXXXXXXXXX)
  { regex: /MSH-[A-Z0-9]{8,12}/gi, replacement: '[REDACTED_HEALTH_ID]' },
  // JWTs / Bearer tokens
  { regex: /Bearer\s+[A-Za-z0-9-_=]+\.[A-Za-z0-9-_=]+\.?[A-Za-z0-9-_.+/=]*/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
  // Database connection URLs with passwords
  { regex: /postgres(ql)?:\/\/[^:]+:[^@]+@[^\s"']+/gi, replacement: 'postgresql://[REDACTED_USER]:[REDACTED_PW]@[REDACTED_HOST]' },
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
    if (typeof window !== 'undefined' && (window as any).__MEDSPHERE_TELEMETRY__) {
      (window as any).__MEDSPHERE_TELEMETRY__.captureException?.(sanitizedError);
    }
  },
};
