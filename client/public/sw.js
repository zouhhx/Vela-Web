const CACHE_NAME = 'velora-web-v2';

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/fonts/inter_extralight.ttf',
  '/fonts/inter_light.ttf',
  '/fonts/inter_regular.ttf',
  '/fonts/inter_medium.ttf',
  '/fonts/inter_semibold.ttf',
  '/fonts/inter_bold.ttf',
  '/audio/accel_default_60.wav',
  '/audio/accel_default_100.wav',
  '/audio/accel_bingtang_60.wav',
  '/audio/accel_bingtang_100.wav',
  '/audio/accel_moli_60.wav',
  '/audio/accel_moli_100.wav',
  '/audio/accel_suda_60.wav',
  '/audio/accel_suda_100.wav',
  '/audio/accel_baihua_60.wav',
  '/audio/accel_baihua_100.wav',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/ws/') ||
    url.pathname.startsWith('/_AMapService')
  ) {
    return;
  }

  // Navigation requests: network-first with cached shell fallback for offline PWA launch
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return resp;
        })
        .catch(() => caches.match('/index.html').then((r) => r || Response.error())),
    );
    return;
  }

  // Static assets (bundles, fonts, offline WAVs, icons): cache-first + background refresh
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((resp) => {
        if (resp.ok && resp.type === 'basic') {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return resp;
      });
    }),
  );
});
