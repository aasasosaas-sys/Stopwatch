/* 勉強クエスト service worker: keeps a copy of the app on the phone (quick start, works without a signal),
   shows push notifications and opens the app when one is tapped. */
const KEEP = 'quest-app-1', PAGE = './', WAIT = 1500;
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(KEEP).then(k => k.add(PAGE)).catch(() => {})); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

/* the page: the newest version when the server answers quickly, otherwise the kept copy (the new one is kept for the next start) */
async function page(req, e){
  const box = await caches.open(KEEP), kept = await box.match(PAGE);
  const net = fetch(req.url, {cache: 'no-cache', credentials: 'same-origin'}).then(r => { if (r.ok && !r.redirected) e.waitUntil(box.put(PAGE, r.clone())); return r; });
  if (!kept) return net;
  e.waitUntil(net.catch(() => {}));
  const r = await Promise.race([net.catch(() => null), new Promise(ok => setTimeout(ok, WAIT, null))]);
  return r && r.ok ? r : kept;
}
/* hd.js?v=..., icons, face/ (finding faces, only for the camera mode): a given address never changes its contents, so the kept copy is always right */
async function file(req, url){
  const box = await caches.open(KEEP), kept = await box.match(req); if (kept) return kept;
  const r = await fetch(req);
  if (r.ok) { if (url.pathname.endsWith('/hd.js')) for (const k of await box.keys()) if (new URL(k.url).pathname === url.pathname) await box.delete(k); await box.put(req, r.clone()); }
  return r;
}
self.addEventListener('fetch', e => {
  const q = e.request, url = new URL(q.url), root = new URL(PAGE, self.registration.scope).pathname;
  if (q.method !== 'GET' || url.origin !== self.location.origin) return;
  if (q.mode === 'navigate') { if (url.pathname === root || url.pathname === root + 'index.html') e.respondWith(page(q, e)); }
  else if (url.pathname === root + 'hd.js' && url.search || url.pathname.startsWith(root + 'icons/') || url.pathname.startsWith(root + 'face/')) e.respondWith(file(q, url));
});
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = {title: '勉強クエスト', body: e.data ? e.data.text() : ''}; }
  e.waitUntil(self.registration.showNotification(d.title || '勉強クエスト', {
    body: d.body || '',
    tag: d.tag || 'quest',
    renotify: true,
    icon: 'icons/icon-192.png',
    badge: 'icons/favicon-32.png',
    data: {url: './'}
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('./');
  })());
});
