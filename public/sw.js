/* Private-by-design: never cache authenticated HTML, RSC, API responses, photos,
   customer data, or mutations. Offline mode is a static, non-sensitive shell. */
const VERSION = 'xolt-static-v2';
const CORE = [
  '/offline.html',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon.svg',
];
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
            .filter((k) => (k.startsWith('xolt-') || k.startsWith('ustax-')) && k !== VERSION)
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
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
    return;
  }
  const safe = url.pathname.startsWith('/_next/static/') || CORE.includes(url.pathname);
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
                keys.find((k) => !CORE.includes(new URL(k.url).pathname)) || keys[0],
              );
          })(),
        );
      }
      return response;
    }),
  );
});
