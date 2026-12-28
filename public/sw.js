const CACHE = 'relay-public-offline-v1';
const OFFLINE = '/offline.html';
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.add(new Request(OFFLINE, {cache:'reload'}))));
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('relay-public-offline-') && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  // Do not intercept POSTs, API calls, provider calls or cross-origin requests.
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/') || request.mode !== 'navigate') return;
  event.respondWith(fetch(request).catch(async () => {
    const cached = await caches.match(OFFLINE);
    return cached || new Response('Relay is offline. Reconnect to continue.', {status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
  }));
});
