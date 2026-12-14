/* ==========================================================================
   sw.js — Service Worker PWA Hors-ligne (iPad mini / GitHub Pages)
   Met en cache l'application complète + tuiles de cartes consultées en Wi-Fi
   ========================================================================== */

const APP_CACHE = 'log-perfos-app-v19';
const TILE_CACHE = 'log-perfos-tiles-v1';

const APP_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './lib/leaflet.css',
  './lib/leaflet.js',
  './lib/html2canvas.min.js',
  './lib/jspdf.umd.min.js',
  './data/points.js',
  './data/procedures.js',
  './data/airways.js',
  './data/routes.js',
  './data/aircraft.js',
  './data/fennec_curves.js',
  './data/fpl_logos.js',
  './js/wmm.js',
  './js/airac.js',
  './js/sync.js',
  './js/procedures.js',
  './js/miac2.js',
  './js/pdf_export.js',
  './js/nav.js',
  './js/fennec.js',
  './js/gnss.js',
  './js/proc_plate.js',
  './js/map.js',
  './js/views_core.js',
  './js/views_extra.js',
  './js/app.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(APP_CACHE).then(cache => cache.addAll(APP_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== APP_CACHE && k !== TILE_CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;

  // 1. AIRAC remote JSON files -> Network-first (fresh cycle when online, cache fallback offline)
  if (url.pathname.endsWith('airac_meta.json') || url.pathname.endsWith('airac_points.json') || url.pathname.endsWith('procedures.json') || url.pathname.endsWith('airways.json')) {
    event.respondWith(
      fetch(event.request)
        .then(res => {
          const clone = res.clone();
          caches.open(APP_CACHE).then(c => c.put(event.request, clone));
          return res;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // 2. Map tiles (IGN OACI-VFR, OpenFlightMaps, OpenTopoMap, OSM) -> Cache-first for offline flight access!
  if (url.hostname.includes('geopf.fr') || url.hostname.includes('newaydata.com') || url.hostname.includes('openstreetmap.org') || url.hostname.includes('opentopomap.org')) {
    event.respondWith(
      caches.open(TILE_CACHE).then(cache =>
        cache.match(event.request, { ignoreVary: true }).then(cached => {
          if (cached) return cached;
          return fetch(event.request).then(res => {
            if (res && (res.ok || res.type === 'opaque')) {
              cache.put(event.request, res.clone());
            }
            return res;
          }).catch(() => cached || new Response('', { status: 504 }));
        })
      )
    );
    return;
  }

  // 3. Local app shell -> Network-first when online (gets updates), instant cache fallback offline
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(event.request)
        .then(res => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(APP_CACHE).then(c => c.put(event.request, clone));
          }
          return res;
        })
        .catch(() => caches.match(event.request))
    );
  }
});
