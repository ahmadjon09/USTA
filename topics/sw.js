/* Vite injects a version and an allowlist of public shell files. No API,
   photo request, authenticated HTML, or mutation is ever served by this worker. */
const CACHE = 'usta-topics-__VERSION__';
const SHELL = '/topics/';
const STATIC = new Set(__ASSETS__);
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([SHELL, ...STATIC]))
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
            .filter((key) => key.startsWith('usta-topics-') && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (origin !== self.location.origin || request.method !== 'GET') return;
  if (request.mode === 'navigate' && pathname === SHELL) {
    event.respondWith(fetch(request).catch(async () => (await caches.open(CACHE)).match(SHELL)));
  } else if (STATIC.has(pathname)) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => (await cache.match(pathname)) ?? fetch(request)),
    );
  }
});
