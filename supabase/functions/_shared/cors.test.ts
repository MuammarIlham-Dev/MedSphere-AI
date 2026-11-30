import { assertEquals } from 'jsr:@std/assert@1';
import { buildCorsHeaders, resolveAllowedOrigin, handleOptions } from './cors.ts';

Deno.test('resolveAllowedOrigin fails closed outside allowlist when APP_ORIGIN is set', () => {
  const configured = 'https://medsphere-ai.pages.dev, https://staging.medsphere.example';
  assertEquals(resolveAllowedOrigin('https://medsphere-ai.pages.dev', configured), 'https://medsphere-ai.pages.dev');
  assertEquals(resolveAllowedOrigin('https://staging.medsphere.example', configured), 'https://staging.medsphere.example');
  assertEquals(resolveAllowedOrigin('https://evil.example', configured), null);
  assertEquals(resolveAllowedOrigin('http://localhost:5173', configured), null);
  assertEquals(resolveAllowedOrigin(null, configured), null);
});

Deno.test('resolveAllowedOrigin only allows localhost dev origins when APP_ORIGIN is unset', () => {
  assertEquals(resolveAllowedOrigin('http://localhost:5173', undefined), 'http://localhost:5173');
  assertEquals(resolveAllowedOrigin('http://127.0.0.1:5173', undefined), 'http://127.0.0.1:5173');
  assertEquals(resolveAllowedOrigin('https://attacker.example', undefined), null);
});

Deno.test('buildCorsHeaders and handleOptions set Vary: Origin and omit wildcard Access-Control-Allow-Origin', () => {
  const prev = Deno.env.get('APP_ORIGIN');
  try {
    Deno.env.set('APP_ORIGIN', 'https://medsphere-ai.pages.dev');

    const trustedReq = new Request('https://fn.example', {
      method: 'OPTIONS',
      headers: { Origin: 'https://medsphere-ai.pages.dev' },
    });
    const trustedPreflight = handleOptions(trustedReq);
    assertEquals(trustedPreflight?.headers.get('Access-Control-Allow-Origin'), 'https://medsphere-ai.pages.dev');
    assertEquals(trustedPreflight?.headers.get('Access-Control-Allow-Methods'), 'GET, POST, OPTIONS');
    assertEquals(trustedPreflight?.headers.get('Vary'), 'Origin');

    const untrustedReq = new Request('https://fn.example', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
    });
    const headers = buildCorsHeaders(untrustedReq, 'x-custom-secret');
    assertEquals(headers['Access-Control-Allow-Origin'], undefined);
    assertEquals(headers['Access-Control-Allow-Headers']?.includes('x-custom-secret'), true);
    assertEquals(headers.Vary, 'Origin');
  } finally {
    if (prev === undefined) Deno.env.delete('APP_ORIGIN');
    else Deno.env.set('APP_ORIGIN', prev);
  }
});
