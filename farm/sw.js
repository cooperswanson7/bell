// Shows each buzz and keeps the last 20 on this device, so the app has something to show when opened.
const KEEP = 20, STORE = 'farm-buzzes', KEY = './buzzes.json';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
// Always ask the server whether a file changed, so a new version shows up on the next open.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }));
});

async function remember(item) {
  const cache = await caches.open(STORE);
  const old = await cache.match(KEY);
  const list = old ? await old.json() : [];
  await cache.put(KEY, new Response(JSON.stringify([item, ...list].slice(0, KEEP))));
}

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  const title = data.title || 'Farm', body = data.body || '';
  event.waitUntil(Promise.all([
    self.registration.showNotification(title, { body, icon: 'church-192.png', badge: 'church-192.png' }),
    remember({ title, body: data.say || body, kind: data.kind || '', at: Date.now() }).then(() => self.clients.matchAll({ type: 'window' })).then((l) => l.forEach((c) => c.postMessage('new'))),
  ]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const mine = list.find((c) => c.url.startsWith(self.registration.scope));
    return mine ? mine.focus() : self.clients.openWindow('./');
  }));
});
