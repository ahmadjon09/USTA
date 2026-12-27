/* Private-by-design: never cache authenticated HTML, RSC, API responses, photos,
   customer data, or mutations. Offline mode is a static, non-sensitive shell. */
const VERSION = 'ustaxona-static-v6';
const OFFLINE = '/offline.html?v=ustaxona-2';
const CORE = [
  OFFLINE,
  '/manifest.json?v=ustaxona-2',
  '/icons/icon-192.png?v=ustaxona-2',
  '/icons/icon-512.png?v=ustaxona-2',
  '/icons/maskable-512.png?v=ustaxona-2',
  '/icons/apple-touch-icon.png?v=ustaxona-2',
  '/icons/icon.svg?v=ustaxona-2',
];
const CORE_PATHS = new Set(CORE.map((path) => new URL(path, self.location.origin).pathname));
self.addEventListener('install', (event) =>
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(CORE))
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener('activate', (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                (k.startsWith('ustaxona-') || k.startsWith('xolt-') || k.startsWith('ustax-')) &&
                k !== VERSION,
            )
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener('fetch', (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/topics' ||
    url.pathname.startsWith('/topics/')
  )
    return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE)));
    return;
  }
  const safe = url.pathname.startsWith('/_next/static/') || CORE_PATHS.has(url.pathname);
  if (!safe) return;
  event.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        const copy = response.clone();
        event.waitUntil(
          (async () => {
            await cache.put(request, copy);
            const keys = await cache.keys();
            if (keys.length > 100)
              await cache.delete(
                keys.find((k) => {
                  const cachedUrl = new URL(k.url);
                  return !CORE.includes(cachedUrl.pathname + cachedUrl.search);
                }) || keys[0],
              );
          })(),
        );
      }
      return response;
    }),
  );
});
