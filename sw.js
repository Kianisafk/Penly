// Penly offline helper: keeps a copy of the app so it opens without internet.
const CACHE = 'penly-v11';
const LOCAL = ['./', './index.html', './styles.css', './manifest.json', './icon-180.png', './icon-192.png', './icon-512.png',
  './js/main.js', './js/app.js', './js/util.js', './js/store.js', './js/ink.js', './js/data.js', './js/editor.js', './js/ui.js', './js/vendor/preact-htm.js'];
const CDN = ['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all([
    ...LOCAL.map(u => fetch(u, {cache: 'reload'}).then(r => r.ok && c.put(u, r)).catch(() => {})),
    ...CDN.map(u => { const req = new Request(u, {mode: 'no-cors'}); return fetch(req).then(r => c.put(req, r)).catch(() => {}); })
  ])));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
// Network first (so updates arrive), cached copy when offline.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok || r.type === 'opaque'){ const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request, {ignoreSearch: true}).then(r => r || (e.request.mode === 'navigate' ? caches.match('./index.html') : undefined))));
});
