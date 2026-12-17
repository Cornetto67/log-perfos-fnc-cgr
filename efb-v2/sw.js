/* ==========================================================================
   efb-v2/sw.js — Service Worker PWA Hors-ligne dédié FENNEC Prep + EFB v2
   ========================================================================== */

const APP_CACHE = 'fennec-efb-v2-app-v13';
const TILE_CACHE = 'log-perfos-tiles-v1';

const APP_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/v2.css',
  './lib/pdf.min.js',
  './lib/pdf.worker.min.js',
  './js/efb_weather.js',
  './js/efb_profile.js',
  './js/efb_annotate.js',
  './js/efb_plate_on_map.js',
  './js/efb_plates_ff.js',
  './js/router.js',
  './js/qff_map_cockpit.js',
  './js/efb_live.js',
  './js/app_v2.js',
  '../data/sia_plates_index.js',
  '../css/styles.css',
  '../lib/leaflet.css',
  '../lib/leaflet.js',
  '../lib/html2canvas.min.js',
  '../lib/jspdf.umd.min.js',
  '../data/points.js',
  '../data/procedures.js',
  '../data/airways.js',
  '../data/routes.js',
  '../data/aircraft.js',
  '../data/fennec_curves.js',
  '../data/fpl_logos.js',
  '../js/wmm.js',
  '../js/airac.js',
  '../js/sync.js',
  '../js/procedures.js',
  '../js/miac2.js',
  '../js/pdf_export.js',
  '../js/nav.js',
  '../js/fennec.js',
  '../js/gnss.js',
  '../js/proc_plate.js',
  '../js/map.js',
  '../js/views_core.js',
  '../js/views_extra.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(APP_CACHE).then(cache => cache.addAll(APP_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k.startsWith('fennec-efb-v2-') && k !== APP_CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;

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

  if (url.hostname.includes('geopf.fr') || url.hostname.includes('newaydata.com') || url.hostname.includes('openstreetmap.org') || url.hostname.includes('opentopomap.org')) {
    event.respondWith(
      caches.open(TILE_CACHE).then(cache =>
        cache.match(event.request, { ignoreVary: true }).then(cached => {
          if (cached) return cached;
          return fetch(event.request).then(res => {
            if (res && (res.ok || res.type === 'opaque')) cache.put(event.request, res.clone());
            return res;
          }).catch(() => cached || new Response('', { status: 504 }));
        })
      )
    );
    return;
  }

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
