import { describe, it, expect, vi, afterEach } from 'vitest';
import { sanitize, logger } from './logger';

describe('logger & PHI sanitization', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as Window & { __MEDSPHERE_TELEMETRY__?: unknown }).__MEDSPHERE_TELEMETRY__;
  });

  it('redacts emails, phone numbers, health IDs, bearer tokens, and DB URLs from strings', () => {
    const raw =
      'Patient ayesha.rahman@example.com (+8801712345678) ID MSH-AB12CD34 ' +
      'used Bearer eyJhbGciOiJIUzI1NiJ9.payload123.sig456 against postgres://admin:supersecret@db.internal:5432/med';

    const cleaned = sanitize(raw) as string;

    expect(cleaned).not.toContain('ayesha.rahman@example.com');
    expect(cleaned).not.toContain('1712345678');
    expect(cleaned).not.toContain('MSH-AB12CD34');
    expect(cleaned).not.toContain('payload123');
    expect(cleaned).not.toContain('supersecret');
    expect(cleaned).toContain('[REDACTED_EMAIL]');
    expect(cleaned).toContain('[REDACTED_PHONE]');
    expect(cleaned).toContain('[REDACTED_HEALTH_ID]');
    expect(cleaned).toContain('Bearer [REDACTED_TOKEN]');
    expect(cleaned).toContain('postgresql://[REDACTED_USER]:[REDACTED_PW]@[REDACTED_HOST]');
  });

  it('recursively scrubs sensitive keys and preserves safe primitives in objects and arrays', () => {
    const input = {
      patientEmail: 'bob@clinic.org',
      password: 'MyPassword!1',
      apiSecret: 'xyz',
      authToken: 'tok',
      apiKey: 'key123',
      authorization: 'Bearer abc.def.ghi',
      dob: '1990-01-01',
      national_id: '1234567890',
      nested: [{ count: 3, ok: true, phone: '01711-223344' }],
    };

    const cleaned = sanitize(input) as Record<string, unknown>;

    expect(cleaned.patientEmail).toBe('[REDACTED_EMAIL]');
    expect(cleaned.password).toBe('[REDACTED]');
    expect(cleaned.apiSecret).toBe('[REDACTED]');
    expect(cleaned.authToken).toBe('[REDACTED]');
    expect(cleaned.apiKey).toBe('[REDACTED]');
    expect(cleaned.authorization).toBe('[REDACTED]');
    expect(cleaned.dob).toBe('[REDACTED]');
    expect(cleaned.national_id).toBe('[REDACTED]');
    expect(cleaned.nested).toEqual([{ count: 3, ok: true, phone: '[REDACTED_PHONE]' }]);
  });

  it('sanitizes Error messages and forwards scrubbed error telemetry when configured', () => {
    const captureException = vi.fn();
    (window as Window & {
      __MEDSPHERE_TELEMETRY__?: { captureException?: (error: unknown) => void };
    }).__MEDSPHERE_TELEMETRY__ = { captureException };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    logger.error('Sync failed', new Error('Failed for user doc@hospital.org'));

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(captureException).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Error',
        message: 'Failed for user [REDACTED_EMAIL]',
      }),
    );
  });
});
