// Offline support: serve the app from cache, refresh it in the background.
const VERSION = 'sightline-v31';
const AI = 'sightline-ai-1'; // the vision runtime and models (44 MB, and 9 MB more when something is cut out): cached when first used, kept across releases
const FILES = ['./', './index.html', './style.css', './app.js', './poses.js', './poses-photo.js', './ideas.js', './scene.js', './scene-model.js', './place-model.js', './who-model.js', './beauty-model.js', './compose-model.js', './compose.js', './spots.js', './clip-worker.js', './person-model.js', './crop-model.js', './coach.js', './manifest.webmanifest',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== AI).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (new URL(req.url).pathname.includes('/vendor/')) {
    e.respondWith(caches.open(AI).then(async c => (await c.match(req, { ignoreSearch: true })) || fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; })));
    return;
  }
  e.respondWith(caches.open(VERSION).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  }));
});
