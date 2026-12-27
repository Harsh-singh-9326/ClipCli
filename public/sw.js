// ClipCLI Static Asset Service Worker
// Caches ONLY static shell and content-hashed build assets.
// Strictly bypasses /api/* and /i/* so temporary and one-time images are NEVER cached.

const CACHE_VERSION = 'clipcli-static-v3';
const PRECACHE_URLS = ['/favicon.svg', '/favicon.ico', '/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('clipcli-static-') && key !== CACHE_VERSION)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isCacheableStaticPath(pathname) {
  if (pathname.startsWith('/api/') || pathname === '/api') return false;
  if (pathname.startsWith('/i/') || pathname === '/i') return false;
  if (pathname === '/sw.js') return false;
  return (
    pathname.startsWith('/assets/') ||
    pathname === '/favicon.svg' ||
    pathname === '/og-image.png' ||
    pathname === '/og-image.svg'
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never intercept non-GET requests (uploads, deletes, HEAD probes)
  if (request.method !== 'GET') return;

  // Never intercept authenticated requests
  if (request.headers.has('Authorization') || request.headers.has('X-Delete-Token')) {
    return;
  }

  const url = new URL(request.url);

  // Never intercept cross-origin requests
  if (url.origin !== self.location.origin) return;

  // Hard security guard: NEVER touch /api/* or /i/*
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/i/')) {
    return;
  }

  // Content-hashed immutable assets: Cache-First
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok && response.type === 'basic') {
          void cache.put(request, response.clone());
        }
        return response;
      }),
    );
    return;
  }

  // Static icons / OG images: Stale-While-Revalidate
  if (isCacheableStaticPath(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response.ok && response.type === 'basic') {
              void cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkPromise;
      }),
    );
  }
});
