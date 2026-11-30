import { assertEquals } from 'jsr:@std/assert@1';
import { isValidAiResponseShape, redactPayloadPii, redactPii } from './aiSafety.ts';

Deno.test('redactPii preserves UUIDs and ISO timestamps while scrubbing PII', () => {
  const uuid = '12345678-1234-4123-8123-1234567890ab';
  const iso = '2026-11-29T06:30:00.123Z';
  const input = `Record ${uuid} at ${iso} for MSH-ABCD1234 (alice@example.com, +8801711000000, NID 1990123456789)`;
  const redacted = redactPii(input);

  assertEquals(redacted.includes(uuid), true);
  assertEquals(redacted.includes(iso), true);
  assertEquals(redacted.includes('[REDACTED_DHI]'), true);
  assertEquals(redacted.includes('[REDACTED_EMAIL]'), true);
  assertEquals(redacted.includes('[REDACTED_PHONE]'), true);
  assertEquals(redacted.includes('[REDACTED_NID]'), true);
  assertEquals(redacted.includes('alice@example.com'), false);
  assertEquals(redacted.includes('+8801711000000'), false);
});

Deno.test('redactPayloadPii recursively redacts nested payload objects', () => {
  const res = redactPayloadPii({
    symptoms: 'Contact me at bob@clinic.org or +1-555-234-5678',
    records: [{ id: 'a1b2c3d4-1111-4111-8111-111111111111', note: 'DHI MSH-99887766' }],
  }) as { symptoms: string; records: Array<{ id: string; note: string }> };

  assertEquals(res.symptoms.includes('[REDACTED_EMAIL]'), true);
  assertEquals(res.symptoms.includes('[REDACTED_PHONE]'), true);
  assertEquals(res.records[0]?.id, 'a1b2c3d4-1111-4111-8111-111111111111');
  assertEquals(res.records[0]?.note, 'DHI [REDACTED_DHI]');
});

Deno.test('isValidAiResponseShape enforces strict per-task response contracts', () => {
  assertEquals(isValidAiResponseShape('symptom_check', { guidance: 'Rest', confidence: 'Medium', disclaimer: true }), true);
  assertEquals(isValidAiResponseShape('symptom_check', { guidance: 'Rest' }), false);

  assertEquals(isValidAiResponseShape('research_insights', [{ title: 'T1', summary: 'S1' }]), true);
  assertEquals(isValidAiResponseShape('research_insights', [null, 123]), false);

  assertEquals(
    isValidAiResponseShape('draft_soap_note', { subjective: 'S', objective: 'O', assessment: 'A', care_plan: 'P' }),
    true,
  );
  assertEquals(isValidAiResponseShape('draft_soap_note', { subjective: 'S', assessment: 'A' }), false);
});
