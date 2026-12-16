const CACHE_PREFIX = 'dcadmin-portal-';
const CACHE_NAME = `${CACHE_PREFIX}v2`;
const APP_SHELL = ['./', './index.html', './manifest.webmanifest', './pwa-icon.svg'];
const scopeUrl = new URL(self.registration.scope);
const APP_SHELL_PATHS = new Set(APP_SHELL.map((asset) => new URL(asset, scopeUrl).pathname));
const OFFLINE_PAGE = new URL('./index.html', scopeUrl).href;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const removeOldPortalCaches = caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key))
  ));
  event.waitUntil(Promise.all([removeOldPortalCaches, self.clients.claim()]));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== scopeUrl.origin || !APP_SHELL_PATHS.has(requestUrl.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        await cache.put(request, response.clone());
      }
      return response;
    } catch (error) {
      const cached = await cache.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') {
        const offlinePage = await cache.match(OFFLINE_PAGE);
        if (offlinePage) return offlinePage;
      }
      throw error;
    }
  })());
});
