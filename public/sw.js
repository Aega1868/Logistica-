// Service Worker — Codizulca Enrutador & App Offline de Choferes (iOS + Android)
const APP_CACHE = 'codizulca-app-v3';
const TILE_CACHE = 'codizulca-osm-tiles-v1';
const MAX_CACHED_TILES = 450;

const CORE_ASSETS = [
  '/',
  '/?chofer=app',
  '/index.html',
  '/manifest.webmanifest',
  '/logo-codizulca.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(APP_CACHE)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== APP_CACHE && k !== TILE_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function trimTileCache() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (keys.length > MAX_CACHED_TILES) {
    const excess = keys.length - MAX_CACHED_TILES;
    for (let i = 0; i < excess; i++) {
      await cache.delete(keys[i]);
    }
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never cache Supabase REST/Auth/RPC network calls (handled via localStorage offline queue)
  if (url.hostname.includes('supabase.co') || url.hostname.includes('googleapis.com')) {
    return;
  }

  // OpenStreetMap tiles: Cache-First so the driver's croquis map works 100% offline on the road
  if (url.hostname.includes('tile.openstreetmap.org')) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok) {
            cache.put(req, fresh.clone());
            trimTileCache();
          }
          return fresh;
        } catch {
          return cached || new Response('', { status: 504 });
        }
      })
    );
    return;
  }

  // Never intercept Vite dev HMR / source / prebundled deps modules
  if (
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/')
  ) {
    return;
  }

  // Same-origin navigations & static assets: Network-First with offline fallback to cache
  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate') {
      event.respondWith(
        fetch(req)
          .then((resp) => {
            if (resp && resp.ok) {
              caches.open(APP_CACHE).then((c) => {
                c.put('/index.html', resp.clone());
                if (url.search.includes('chofer=app')) {
                  c.put('/?chofer=app', resp.clone());
                }
              });
            }
            return resp;
          })
          .catch(async () => {
            const cache = await caches.open(APP_CACHE);
            return (
              (await cache.match(req)) ||
              (await cache.match('/index.html', { ignoreSearch: true })) ||
              (await cache.match('/', { ignoreSearch: true }))
            );
          })
      );
      return;
    }

    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok && !url.pathname.startsWith('/@')) {
            cache.put(req, fresh.clone());
          }
          return fresh;
        } catch {
          const cached = await cache.match(req);
          return cached || new Response('', { status: 504 });
        }
      })
    );
  }
});
