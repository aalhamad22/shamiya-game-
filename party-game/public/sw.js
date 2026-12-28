// Keeps the "add a question" page working with no internet. Fresh files win when online.
const CACHE = 'add-v1';
const FILES = ['/add', '/add.js', '/form.js', '/outbox.js', '/common.js', '/style.css', '/icon.svg', '/icon-180.png', '/icon-192.png', '/add.webmanifest', '/vendor/alexandria-latin-wght-normal.woff2', '/vendor/alexandria-arabic-wght-normal.woff2'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !FILES.includes(u.pathname)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await fetch(e.request, { signal: AbortSignal.timeout(4000) });
      if (r.ok && !r.redirected) c.put(u.pathname, r.clone());
      return r;
    } catch { return (await c.match(u.pathname)) || Response.error(); }
  })());
});
