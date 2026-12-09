/* Service worker: precarga la app y el viaje activo para funcionar sin cobertura.
   Al cambiar app.js, styles.css, index.html o este fichero, subir VERSION. Los viaje.json y
   viajes/index.json van siempre por red primero, asi que cambiar el plan no necesita VERSION. */
const VERSION = 'v4.8.0';
const CACHE = `viaje-nx500-${VERSION}`;
const TILES = 'viaje-nx500-tiles'; // teselas de OpenStreetMap ya vistas (se conservan entre versiones)
const TILES_MAX = 800;
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './viajes/index.json',
  './rutas/historial.json',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-maskable.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      await cache.addAll(SHELL);
      // El viaje activo (plan, tracks, radares, gasolineras) y Leaflet: se precachean sin bloquear
      // la instalacion si algo falla. Otros viajes se cachean al abrirlos.
      try {
        const indice = await (await fetch('./viajes/index.json', { cache: 'no-store' })).json();
        const base = `./viajes/${indice.activo}/`;
        const plan = await (await fetch(base + 'viaje.json', { cache: 'no-store' })).json();
        const extra = [base + 'viaje.json', base + 'radares.json', base + 'gasolineras.json',
          './vendor/leaflet/leaflet.js', './vendor/leaflet/leaflet.css',
          ...plan.itinerario.filter((d) => d.gpx && d.gpx.track).map((d) => base + d.gpx.track)];
        await Promise.all(extra.map((u) => cache.add(u).catch(() => null)));
      } catch (e) { /* sin plan accesible: solo el shell */ }
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== TILES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Teselas del mapa: primero cache, luego red. Las ya vistas quedan disponibles sin cobertura
  // (limite de TILES_MAX entradas; se borran las mas antiguas).
  if (/(^|\.)tile\.openstreetmap\.org$/.test(url.hostname)) {
    event.respondWith(
      caches.open(TILES).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res && res.ok) { cache.put(req, res.clone()); event.waitUntil(trimCache(cache, TILES_MAX)); }
        return res;
      }).catch(() => new Response('', { status: 503 }))
    );
    return;
  }
  if (url.origin !== self.location.origin) return;

  // El plan (JSON) va siempre por red primero: asi cualquier cambio subido al
  // repositorio se ve al abrir la app. Sin cobertura se sirve la ultima copia.
  if (url.pathname.endsWith('/viaje.json') || url.pathname.endsWith('/viajes/index.json') || url.pathname.endsWith('/rutas/historial.json')) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 6000);
          const res = await fetch(req, { cache: 'no-store', signal: ctrl.signal });
          clearTimeout(timer);
          if (res && res.ok) { cache.put(req, res.clone()); return res; }
          throw new Error('bad response');
        } catch (e) {
          const cached = await cache.match(req, { ignoreSearch: true });
          if (!cached) throw e;
          const headers = new Headers(cached.headers);
          headers.set('X-Viaje-Cache', 'offline');
          return new Response(await cached.blob(), { status: 200, headers });
        }
      })
    );
    return;
  }

  // Resto de la app: responde desde caché al instante y refresca en segundo plano.
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => null);
      if (cached) return cached;
      const res = await network;
      if (res) return res;
      if (req.mode === 'navigate') return cache.match('./index.html');
      return new Response('Sin conexión', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    })
  );
});

async function trimCache(cache, max) {
  const keys = await cache.keys();
  if (keys.length <= max) return;
  await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
}

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});
