const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '../..');
const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
const workerSource = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
const scope = 'https://dcg0.github.io/DCADMIN/';

function createWorker(fetchImplementation = async () => ({ ok: true, type: 'basic', clone() { return this; } })) {
  const listeners = new Map();
  const deleted = [];
  const cacheEntries = new Map();
  const createCache = () => ({
    async addAll(assets) {
      for (const asset of assets) cacheEntries.set(new URL(asset, scope).href, { asset });
    },
    async put(request, response) {
      cacheEntries.set(typeof request === 'string' ? request : request.url, response);
    },
    async match(request) {
      return cacheEntries.get(typeof request === 'string' ? request : request.url);
    },
  });
  const stores = new Map();
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, createCache());
      return stores.get(name);
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) {
      deleted.push(name);
      return stores.delete(name);
    },
  };
  const self = {
    registration: { scope },
    location: { origin: new URL(scope).origin },
    clients: { async claim() {} },
    addEventListener(name, listener) { listeners.set(name, listener); },
    skipWaiting() {},
  };

  vm.runInNewContext(workerSource, { self, caches, fetch: fetchImplementation, URL, Promise }, { filename: 'sw.js' });
  return { listeners, caches, cacheEntries, deleted, stores };
}

function runLifecycleListener(listener) {
  let pending;
  listener({ waitUntil(value) { pending = Promise.resolve(value); } });
  return pending;
}

function runFetchListener(listener, request) {
  let response;
  listener({ request, respondWith(value) { response = Promise.resolve(value); } });
  return response;
}

test('la portada es accesible, local y apunta al panel web conocido', () => {
  assert.match(html, /<html lang="es">/);
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.match(html, /class="skip-link"/);
  assert.match(html, /id="install-app"/);
  assert.match(html, /href="https:\/\/dcg0\.github\.io\/DC-laboratory\/"/);
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.doesNotMatch(html, /href="https:\/\/dcg0\.github\.io\/DCADMIN\/"/);
  for (const match of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) {
    assert.match(match[0], /rel="noopener"/);
  }
});

test('la activación solo elimina versiones antiguas del caché propio', async () => {
  const worker = createWorker();
  worker.stores.set('dcadmin-portal-v1', {});
  worker.stores.set('other-app-cache', {});
  worker.stores.set('dcadmin-portal-v2', {});

  await runLifecycleListener(worker.listeners.get('activate'));

  assert.deepEqual(worker.deleted, ['dcadmin-portal-v1']);
  assert.equal(worker.stores.has('other-app-cache'), true);
  assert.equal(worker.stores.has('dcadmin-portal-v2'), true);
});

test('el shell solo guarda respuestas correctas del mismo origen', async () => {
  const worker = createWorker(async () => ({ ok: true, type: 'basic', clone() { return { cachedCopy: true }; } }));
  const request = { method: 'GET', url: `${scope}index.html`, mode: 'navigate' };
  const response = await runFetchListener(worker.listeners.get('fetch'), request);
  const cache = await worker.caches.open('dcadmin-portal-v2');

  assert.equal(response.ok, true);
  assert.deepEqual(await cache.match(request), { cachedCopy: true });

  const failedWorker = createWorker(async () => ({ ok: false, type: 'basic', clone() { return { shouldNotCache: true }; } }));
  const failedRequest = { method: 'GET', url: `${scope}manifest.webmanifest`, mode: 'cors' };
  await runFetchListener(failedWorker.listeners.get('fetch'), failedRequest);
  const failedCache = await failedWorker.caches.open('dcadmin-portal-v2');
  assert.equal(await failedCache.match(failedRequest), undefined);
});

test('el service worker no intercepta solicitudes ajenas ni métodos de escritura', () => {
  const worker = createWorker();
  const handler = worker.listeners.get('fetch');
  let intercepted = false;

  handler({ request: { method: 'GET', url: 'https://example.com/DCADMIN/index.html' }, respondWith() { intercepted = true; } });
  handler({ request: { method: 'POST', url: `${scope}index.html` }, respondWith() { intercepted = true; } });
  handler({ request: { method: 'GET', url: `${scope}private-data.json` }, respondWith() { intercepted = true; } });

  assert.equal(intercepted, false);
});

test('sin red, una navegación puede usar la portada cacheada como último recurso', async () => {
  const worker = createWorker(async () => { throw new Error('offline'); });
  const cache = await worker.caches.open('dcadmin-portal-v2');
  const offlinePage = new URL('./index.html', scope).href;
  await cache.put(offlinePage, { offline: true });

  const response = await runFetchListener(worker.listeners.get('fetch'), {
    method: 'GET',
    url: scope,
    mode: 'navigate',
  });

  assert.deepEqual(response, { offline: true });
});
