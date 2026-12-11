const CACHE_NAME = 'mmcr-ipad-v1';
const STATIC_ASSETS = [
  '/manifest-ipad.webmanifest',
  '/assets/icons/png/patient-twin-vision.png',
  '/assets/icons/png/3d-facial-scan.png',
  '/assets/icons/png/ios-model.png',
  '/assets/icons/png/cbct-3d-scan.png',
  '/assets/icons/png/digital-case-summary.png',
  '/assets/icons/png/patient-info-id.png',
  '/assets/icons/png/cloud-sync-and-backup.png',
  '/assets/icons/png/medical-history-case.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || req.headers.get('range')) return;

  if (STATIC_ASSETS.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req).then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
        }
        return res;
      }))
    );
    return;
  }

  if (url.pathname === '/ipad' || url.pathname.endsWith('.html') || url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
  }
});
