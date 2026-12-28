// Lets the installed app open quickly, and open at all without internet.
// The page itself always comes from the network when possible, so players get updates.
const CACHE = 'ludo-1';
// On a very slow connection the saved page opens after this long, and updates come the next time.
const PATIENCE_MS = 3000;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  // Other apps on the same github.io address have their own caches: touch only ours.
  for (const key of await caches.keys()) if (key.startsWith('ludo-') && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const { request } = e, url = new URL(request.url), scope = self.registration.scope;
  if (request.method !== 'GET' || !url.href.startsWith(scope)) return;
  if (request.mode === 'navigate') {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const saved = await cache.match(scope), asked = fetch(request);
        asked.catch(() => {}); // it may fail after the saved page has opened
        const fresh = await (saved ? Promise.race([asked, new Promise(r => setTimeout(r, PATIENCE_MS))]) : asked);
        if (!fresh) return saved;
        if (fresh.ok) {
          await cache.put(scope, fresh.clone());
          // Drop files that belong to older versions.
          const html = await fresh.clone().text();
          for (const old of await cache.keys())
            if (/\/assets\/.*\.(js|css)$/.test(old.url) && !html.includes(old.url.split('/').pop())) await cache.delete(old);
        }
        return fresh;
      } catch {
        return (await cache.match(scope)) ?? Response.error();
      }
    })());
  } else if (/\/assets\//.test(url.pathname)) {
    // These file names change whenever their content does.
    e.respondWith((async () => {
      const cache = await caches.open(CACHE), hit = await cache.match(request);
      if (hit) return hit;
      const fresh = await fetch(request);
      if (fresh.ok) await cache.put(request, fresh.clone());
      return fresh;
    })());
  }
});
