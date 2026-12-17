// Bewaart de pagina (en de 3D-weergave) op de telefoon, zodat alles ook op de golfbaan zonder internet opent.
const VERSIE = 'golf-tempo-4';
const BESTANDEN = ['./', 'index.html', 'manifest.webmanifest', 'icoon-192.png', 'icoon-512.png',
  '3d/index.html', '3d/swing3d.js', '3d/lib/three.module.js', '3d/lib/three.core.js', '3d/lib/OrbitControls.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSIE).then(c => c.addAll(BESTANDEN)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(namen => Promise.all(namen.filter(n => n !== VERSIE).map(n => caches.delete(n)))));
  self.clients.claim();
});

// Eerst internet proberen (nieuwste versie), anders de bewaarde versie gebruiken.
// Het deel na '?' (zoals ?bron=telefoon&a=35) telt niet mee: het blijft dezelfde pagina.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  const sleutel = new URL(e.request.url);
  sleutel.search = '';
  e.respondWith(
    fetch(e.request)
      .then(r => { if (r.ok) { const kopie = r.clone(); caches.open(VERSIE).then(c => c.put(sleutel.href, kopie)); } return r; })
      .catch(() => caches.match(sleutel.href))
  );
});
