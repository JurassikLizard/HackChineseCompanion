/* HC Companion service worker — offline app shell.
 * Strategy: network-first for same-origin shell assets with cache fallback,
 * so updates are picked up immediately while offline use still works.
 * API requests (/api/...) and cross-origin requests (adapter, S3 audio) are never intercepted.
 */

const VERSION = 'hc-companion-v1.2.1';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './js/app.js',
  './js/api.js',
  './js/audio.js',
  './js/demo-adapter.js',
  './js/demo-data.js',
  './js/errors.js',
  './js/icons.js',
  './js/normalize.js',
  './js/push.js',
  './js/stats.js',
  './js/store.js',
  './js/ui.js',
  './js/util.js',
  './js/views/home.js',
  './js/views/list.js',
  './js/views/lists.js',
  './js/views/progress.js',
  './js/views/settings.js',
  './js/views/study.js',
  './js/views/welcome.js',
  './js/views/word.js',
  './js/views/words.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

/* ------------------------- daily reminder pushes ------------------------- */

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'HC Companion';
  const options = {
    body: data.body || '',
    tag: data.tag || 'daily-streak-reminder',
    icon: './icons/icon-192.png',
    badge: './icons/favicon-32.png',
    data: { url: data.url || './#/home' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || './#/home', self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        try {
          if ('navigate' in client) await client.navigate(target);
          await client.focus();
          return;
        } catch { /* try the next window */ }
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  // Only same-origin requests inside our scope are shell assets.
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;
  const relative = url.pathname.slice(scope.pathname.length);

  // Never cache API traffic — the adapter manages caching, and writes must reach it directly.
  if (relative.startsWith('api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, './index.html'));
    return;
  }

  // Static shell assets (JS modules, CSS, manifest, icons).
  if (/\.(?:js|mjs|css|webmanifest|json|png|svg|ico|woff2?|html)$/.test(relative) || relative === '') {
    event.respondWith(networkFirst(req));
  }
});

async function networkFirst(req, fallbackUrl) {
  const cache = await caches.open(VERSION);
  try {
    const response = await fetch(req);
    if (response && response.ok && response.type === 'basic') {
      cache.put(req, response.clone()).catch(() => {});
    }
    return response;
  } catch (err) {
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await cache.match(fallbackUrl);
      if (fallback) return fallback;
    }
    if (req.mode === 'navigate') {
      const index = await cache.match('./index.html');
      if (index) return index;
    }
    return new Response(
      JSON.stringify({ error: { code: 'offline', message: 'You are offline and this resource is not cached.', retryable: true } }),
      { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } },
    );
  }
}
