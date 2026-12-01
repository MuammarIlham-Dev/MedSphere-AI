interface PrecacheEntry {
  url: string;
  revision?: string | null;
}

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwFetchEvent extends Event {
  request: Request;
  respondWith(response: Promise<Response> | Response): void;
}

interface SwClients {
  claim(): Promise<void>;
}

interface SwGlobalScope {
  __WB_MANIFEST: Array<PrecacheEntry | string>;
  location: Location;
  caches: CacheStorage;
  clients: SwClients;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: SwExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: SwFetchEvent) => void): void;
}

const sw = globalThis as unknown as SwGlobalScope;
const RAW_MANIFEST = (self as unknown as SwGlobalScope).__WB_MANIFEST;
const MANIFEST_ENTRIES: Array<PrecacheEntry | string> = Array.isArray(RAW_MANIFEST) ? RAW_MANIFEST : [];

function hashManifest(entries: Array<PrecacheEntry | string>): string {
  const tokens = entries
    .map((entry) => (typeof entry === 'string' ? entry : `${entry.url}@${entry.revision ?? ''}`))
    .sort();
  let hash = 0x811c9dc5;
  for (const token of tokens) {
    for (let i = 0; i < token.length; i += 1) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0x1e;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

const PRECACHE_NAME = `medsphere-precache-${hashManifest(MANIFEST_ENTRIES)}`;

function getManifestUrls(): string[] {
  const urls = new Set<string>(['/offline.html', '/offline.js']);
  for (const entry of MANIFEST_ENTRIES) {
    const rawUrl = typeof entry === 'string' ? entry : entry.url;
    if (!rawUrl) continue;
    const normalized = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
    urls.add(normalized);
  }
  return Array.from(urls);
}

sw.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await sw.caches.open(PRECACHE_NAME);
      const requests = getManifestUrls().map((url) => new Request(url, { cache: 'reload' }));
      await cache.addAll(requests);
      await sw.skipWaiting();
    })(),
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await sw.caches.keys();
      await Promise.all(
        names
          .filter((name) => name !== PRECACHE_NAME)
          .map((name) => sw.caches.delete(name)),
      );
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request);
        } catch {
          try {
            const cache = await sw.caches.open(PRECACHE_NAME);
            const cachedOffline = await cache.match('/offline.html');
            return cachedOffline ?? Response.error();
          } catch {
            return Response.error();
          }
        }
      })(),
    );
    return;
  }

  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== sw.location.origin || url.pathname.startsWith('/api/')) return;

  // Serve precached static assets cleanly while never caching runtime API/PHI data.
  event.respondWith(
    (async () => {
      try {
        const cache = await sw.caches.open(PRECACHE_NAME);
        const cached = await cache.match(request);
        if (cached) return cached;
        return await fetch(request);
      } catch {
        return Response.error();
      }
    })(),
  );
});

export {};
