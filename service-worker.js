// Caddie Triangle Pro — service worker
// App-shell precache + runtime caching so the app installs and works offline.
// Bump CACHE_VERSION whenever the precached assets change to force an update.
const CACHE_VERSION = 'caddie-pro-beta-shell-v3';
const RUNTIME_CACHE = 'caddie-pro-beta-runtime-v3';

// Paths are relative to the service worker's scope (this folder), so it works
// both locally and under the GitHub Pages subpath.
const APP_SHELL = [
  './',
  './index.html',
  './legacy-scorecard.html',
  './register-service-worker.js',
  './field-capture.js',
  './styles.css',
  './app.js',
  './manifest.json',
  './caddie-icon-v3-192.png',
  './caddie-icon-v3-512.png',
  './caddie-icon-v3-180.png',
  './caddie-icon-v3-48.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('caddie-pro-') && k !== CACHE_VERSION && k !== RUNTIME_CACHE)
            .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  // Navigation requests: try network, fall back to cached shell (offline).
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match(req, { ignoreSearch: true }).then((cached) => cached || Response.error()))
    );
    return;
  }

  // Everything else: cache-first, then network. Successful responses
  // (including cross-origin Google Fonts) are added to a runtime cache so
  // subsequent offline loads keep their styling.
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(RUNTIME_CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => cached);
    })
  );
});
