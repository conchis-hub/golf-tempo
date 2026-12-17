// Bewaart de pagina op de telefoon, zodat hij ook op de golfbaan zonder internet opent.
const VERSIE = 'golf-tempo-2';
const BESTANDEN = ['./', 'index.html', 'manifest.webmanifest', 'icoon-192.png', 'icoon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSIE).then(c => c.addAll(BESTANDEN)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(namen => Promise.all(namen.filter(n => n !== VERSIE).map(n => caches.delete(n)))));
  self.clients.claim();
});

// Eerst internet proberen (nieuwste versie), anders de bewaarde versie gebruiken.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then(r => { const kopie = r.clone(); caches.open(VERSIE).then(c => c.put(e.request, kopie)); return r; })
      .catch(() => caches.match(e.request))
  );
});
