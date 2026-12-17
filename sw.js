// ProGestion — service worker : l'application et ses bibliothèques restent disponibles hors ligne.
// Réseau d'abord (toujours la dernière version, 5 s maximum), copie en cache en secours.
const CACHE = 'pg-v12';
const CDN_HOSTS = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      const res = await fetch('index.html', { cache: 'no-store' });
      const html = await res.clone().text();
      await cache.put('index.html', res);
      const urls = new Set(['./', 'manifest.json', 'icon-192.png']);
      for (const m of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
        try {
          const u = new URL(m[1], self.registration.scope);
          if (u.origin === self.location.origin || CDN_HOSTS.includes(u.hostname)) urls.add(u.href);
        } catch (_) {}
      }
      await Promise.all([...urls].map(async u => {
        try { const r = await fetch(u, { mode: new URL(u, self.location.href).origin === self.location.origin ? 'same-origin' : 'cors' }); if (r.ok) await cache.put(u, r); } catch (_) {}
      }));
    } catch (_) {}
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const keep = (r, res) => { if (res && (res.ok || res.type === 'opaque')) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)).catch(() => {}); } return res; };

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === self.location.origin) {
    e.respondWith((async () => {
      const net = fetch(r).then(res => keep(r, res));
      const timeout = new Promise(res => setTimeout(() => res(null), 5000));
      try {
        const res = await Promise.race([net, timeout]);
        if (res) return res;
        const cached = await caches.match(r, { ignoreSearch: r.mode === 'navigate' });
        return cached || await net;
      } catch (_) {
        return (await caches.match(r, { ignoreSearch: r.mode === 'navigate' })) || (r.mode === 'navigate' ? await caches.match('index.html') : null) || Response.error();
      }
    })());
    return;
  }
  if (CDN_HOSTS.includes(u.hostname)) {
    // bibliothèques : copie en cache d'abord, mise à jour en arrière-plan
    e.respondWith((async () => {
      const cached = await caches.match(r);
      const net = fetch(r).then(res => keep(r, res)).catch(() => null);
      return cached || (await net) || Response.error();
    })());
  }
});
