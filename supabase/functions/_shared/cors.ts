const DEFAULT_ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type';
const LOCAL_DEV_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);

export function resolveAllowedOrigin(
  requestOrigin: string | null,
  configuredOriginEnv: string | undefined,
): string | null {
  if (!requestOrigin) return null;

  const configured = (configuredOriginEnv ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (configured.length > 0) {
    return configured.includes(requestOrigin) ? requestOrigin : null;
  }

  // Fail closed for non-local origins when APP_ORIGIN is unconfigured.
  return LOCAL_DEV_ORIGINS.has(requestOrigin) ? requestOrigin : null;
}

export function buildCorsHeaders(
  req: Request,
  extraHeaders?: string,
): Record<string, string> {
  const allowedOrigin = resolveAllowedOrigin(
    req.headers.get('Origin'),
    Deno.env.get('APP_ORIGIN'),
  );
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': extraHeaders
      ? `${DEFAULT_ALLOW_HEADERS}, ${extraHeaders}`
      : DEFAULT_ALLOW_HEADERS,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }
  return headers;
}

export function handleOptions(req: Request, extraHeaders?: string): Response | null {
  if (req.method !== 'OPTIONS') return null;
  return new Response('ok', { headers: buildCorsHeaders(req, extraHeaders) });
}

export function jsonResponse(
  req: Request,
  body: unknown,
  status = 200,
  extraHeaders?: string,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req, extraHeaders),
      'Content-Type': 'application/json',
    },
  });
}

export function textResponse(
  req: Request,
  text: string,
  status = 200,
  extraHeaders?: string,
): Response {
  return new Response(text, {
    status,
    headers: buildCorsHeaders(req, extraHeaders),
  });
}
