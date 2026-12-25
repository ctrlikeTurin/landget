// Service worker: a friendly offline page, plus caching that helps on slow or patchy connections.
// It keeps static files (versioned CSS/JS, icons), uploaded photos served from this site and the last
// good copy of each page. Only same-origin requests are touched: the site's security policy does not let
// a service worker fetch other hosts (unpkg, Supabase), so those go straight to the network.
// It never stores API replies, so account data and listings stay current.
const OFFLINE = '/offline.html';
const STATIC = 'fa-static-v3';
const IMAGES = 'fa-images-v1';
const PAGES = 'fa-pages-v1';
const KEEP = [STATIC, IMAGES, PAGES, 'fa-offline-v1'];
const MAX_IMAGES = 90;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open('fa-offline-v1').then((c) => c.add(OFFLINE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => !KEEP.includes(n)).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});

async function trim(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}
async function cacheFirst(req, name, max) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && (res.ok || res.type === 'opaque')) { cache.put(req, res.clone()); if (max) trim(cache, max); }
  return res;
}
// Pages: the network if it answers within a few seconds, otherwise the last copy we saw.
function pageFirst(req) {
  return new Promise((resolve) => {
    let settled = false;
    const fallback = async () => (await caches.match(req)) || (await caches.match('/')) || (await caches.match(OFFLINE));
    const timer = setTimeout(async () => { const hit = await caches.match(req); if (hit && !settled) { settled = true; resolve(hit); } }, 4000);
    fetch(req).then(async (res) => {
      clearTimeout(timer);
      if (res.ok) { const c = await caches.open(PAGES); c.put(req, res.clone()); }
      if (!settled) { settled = true; resolve(res); }
    }).catch(async () => { clearTimeout(timer); if (!settled) { settled = true; resolve(await fallback()); } });
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (req.mode === 'navigate') { e.respondWith(pageFirst(req)); return; }
  const same = url.origin === self.location.origin;
  if (same && (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/') || url.pathname === '/sw.js')) return;
  if (same && /\.(js|css)$/.test(url.pathname) && url.searchParams.has('v')) { e.respondWith(cacheFirst(req, STATIC)); return; }
  if (same && /^\/(icons\/|logo\.svg)/.test(url.pathname)) { e.respondWith(cacheFirst(req, STATIC)); return; }
  if (same && req.destination === 'image' && url.pathname.startsWith('/uploads/')) {
    e.respondWith(cacheFirst(req, IMAGES, MAX_IMAGES));
  }
});
