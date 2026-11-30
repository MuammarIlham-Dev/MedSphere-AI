import { assertEquals } from 'jsr:@std/assert@1';
import {
  constantTimeEqual,
  mapAegisSpecialtyToMedsphereTerms,
  validateAegisBaseUrl,
  validateReportUploadMeta,
} from './medicalRag.ts';

Deno.test('validateAegisBaseUrl enforces https in prod and allows loopback http only when permitted', () => {
  assertEquals(validateAegisBaseUrl('https://rag.medsphere.internal/'), 'https://rag.medsphere.internal');
  assertEquals(validateAegisBaseUrl('http://rag.medsphere.internal', false), null);
  assertEquals(validateAegisBaseUrl('http://127.0.0.1:8080', false), null);
  assertEquals(validateAegisBaseUrl('http://127.0.0.1:8080', true), 'http://127.0.0.1:8080');
  assertEquals(validateAegisBaseUrl('http://169.254.169.254/latest', true), null);
  assertEquals(validateAegisBaseUrl('https://169.254.169.254', true), null);
});

Deno.test('constantTimeEqual compares strings securely', () => {
  assertEquals(constantTimeEqual('secret-token-1', 'secret-token-1'), true);
  assertEquals(constantTimeEqual('secret-token-1', 'secret-token-2'), false);
  assertEquals(constantTimeEqual('short', 'much-longer'), false);
});

Deno.test('mapAegisSpecialtyToMedsphereTerms maps canonical Aegis specialties to MedSphere terms', () => {
  assertEquals(mapAegisSpecialtyToMedsphereTerms('Endocrinology'), ['Endocrinology']);
  assertEquals(mapAegisSpecialtyToMedsphereTerms('Nephrology & Urology'), ['Nephrology', 'Urology']);
  assertEquals(mapAegisSpecialtyToMedsphereTerms('Oncology / Breast Surgery'), ['Oncology', 'Surgery']);
});

Deno.test('validateReportUploadMeta validates written report extensions and 20 MB cap', () => {
  assertEquals(validateReportUploadMeta('lab_panel.pdf', 1024), {
    ok: true,
    sanitizedName: 'lab_panel.pdf',
  });
  assertEquals(validateReportUploadMeta('scan.dcm', 1024).ok, false);
  assertEquals(validateReportUploadMeta('huge.pdf', 25 * 1024 * 1024).ok, false);
});
