/* Oktanote v12.9.39 — Service Worker
 * App shell: sürümlü, kurulumda önceden önbelleğe alınır.
 * Gezinme: network-first, çevrimdışıyken önbellekteki index.html.
 * Aynı origin statik dosyalar: cache-first.
 * Üçüncü taraf API/harita/Google istekleri önbelleğe ALINMAZ (gizlilik + tazelik).
 * Kullanıcı verileri localStorage/IndexedDB'dedir; SW bunlara dokunmaz.
 */
const CACHE_VERSION = '12.9.39-map-stations-photon1';
const SHELL_CACHE = `yakit-takip-shell-${CACHE_VERSION}`;
const RUNTIME_CACHE = `yakit-takip-runtime-${CACHE_VERSION}`;
// OCR motor dosyaları v6'dan beri değişmedi. Önbellek adı sürümden BAĞIMSIZ;
// böylece v6'dan güncelleyen kullanıcı 5,6 MB'ı yeniden indirmez.
const OCR_VERSION = '6.0.0';
const OCR_CACHE = `yakit-takip-ocr-${OCR_VERSION}`;
const CACHE_PREFIX = 'yakit-takip-';
// v11.1: "Paylaş → Oktanote" ile gelen fiş fotoğrafı (yalnızca cihazda, geçici)
const SHARE_CACHE = 'yakit-takip-share';
const SHARE_KEY = './__shared_receipt__';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './tailwind.css',
  './fonts.css',
  './icons.css',
  './leaflet.css',
  './pwa.css',
  './leaflet.js',
  './pwa.js',
  './ocr.js',
  './app-refuel.js',
  './app-vehicles.js',
  './app-render.js',
  './app.js',
  './app-actions.js',
  './oktanote-date.js',
  './oktanote-escape.js',
  './guards.js',
  './maintenance.js',
  './weather.js',
  './contact.js',
  './legal.js',
  './a11y.js',
  './browse.js',
  './charts.js',
  './map-refuels.js',
  './map-browse.js',
  './map-stations.js',
  './stats-charts.js',
  './statistics-summary.js',
  './advanced-reports.js',
  './theme.js',
  './theme.css',
  './print.css',
  './oktanote-ui.js',
  './map-loader.js',
  './notify.js',
  './budget.js',
  './expense-tools.js',
  './vehicle-photos.js',
  './csv-import.js',
  './stations.js',
  './gps.js',
  './auth.js',
  './supabase-js-2.117.2.js',
  './sync-plan.js',
  './sync.js',
  './cloud-backup-queue.js',
  './cloud-backup.js',
  './LICENSES.txt',
  './settings.js',
  './data-safety.js',
  './state-commit.js',
  './i18n.js',
  './settings-ui.js',
  './inter-latin.woff2',
  './inter-latin-ext.woff2',
  './fa-solid-subset.woff2',
  './fa-brands-subset.woff2',
  './favicon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './screenshot-phone.png',
  './screenshot-desktop.png'
];

// Görseller eksik olsa da temel uygulama kurulabilir. Kod, stil ve manifest
// başarısızsa güncellemeyi durdur: eksik sürüm eski çalışan sürümü ezmesin.
const OPTIONAL_SHELL = new Set([
  './favicon.svg', './icon-192.png', './icon-512.png', './icon-maskable-512.png',
  './apple-touch-icon.png', './screenshot-phone.png', './screenshot-desktop.png'
]);
const SHELL_FETCH_TIMEOUT_MS = 15000;
const SHARE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

async function cacheShellAsset(cache, path) {
  const url = new URL(path, self.registration.scope).href;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SHELL_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(new Request(url, { cache: 'reload', signal: controller.signal }));
    if (!response || !response.ok) throw new Error('App shell dosyası indirilemedi: ' + path);
    await cache.put(url, response);
  } finally { clearTimeout(timer); }
}

// Süre dolmuş veya tarihi bilinmeyen geçici paylaşımı uygulama bir sonraki
// açıldığında sil. Tarayıcı kapalıyken çalışan bir zamanlayıcı vaat edilmez.
async function pruneSharedReceipt() {
  const cache = await caches.open(SHARE_CACHE);
  const response = await cache.match(SHARE_KEY);
  if (!response) return;
  const sharedAt = Number(response.headers.get('X-Shared-At'));
  const age = Date.now() - sharedAt;
  if (!sharedAt || age < 0 || age > SHARE_MAX_AGE_MS) await cache.delete(SHARE_KEY);
}

// OCR varlıkları büyük (~5,6 MB); kurulumda değil, kullanıcı istediğinde önbelleğe alınır.
// NOT: './ocr.js' burada YOK — küçük bir dosya ve APP_SHELL'de sürümlü olarak
// zaten güncelleniyor. Burada tutmak, motor hiç değişmese bile kullanıcıya
// 5,6 MB'ı yeniden indirtiyordu.
const OCR_ASSETS = [
  './tesseract.min.js',
  './tesseract-worker.min.js',
  './tesseract-core-simd-lstm.wasm.js',
  './tur.traineddata.gz'
];

async function precacheOcr() {
  const cache = await caches.open(OCR_CACHE);
  const results = [];
  for (const url of OCR_ASSETS) {
    const existing = await cache.match(url);
    if (existing) { results.push({ url, cached: true }); continue; }
    const res = await fetch(url);
    if (!res.ok) throw new Error('OCR dosyası indirilemedi: ' + url + ' (' + res.status + ')');
    await cache.put(url, res.clone());
    results.push({ url, cached: true });
  }
  return results;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // Her dosyayı ağdan yeniden doğrula; yalnızca opsiyonel varlıklar
    // başarısız olduğunda temel sürüm kurulumuna devam edilebilir.
    const results = await Promise.allSettled(APP_SHELL.map((path) => cacheShellAsset(cache, path)));
    const criticalFailures = results.flatMap((result, i) =>
      result.status === 'rejected' && !OPTIONAL_SHELL.has(APP_SHELL[i]) ? [APP_SHELL[i]] : []);
    if (criticalFailures.length) throw new Error('Temel dosyalar indirilemedi: ' + criticalFailures.join(', '));
    const optionalFailures = results.flatMap((result, i) =>
      result.status === 'rejected' && OPTIONAL_SHELL.has(APP_SHELL[i]) ? [APP_SHELL[i]] : []);
    if (optionalFailures.length) console.warn('İsteğe bağlı dosyalar indirilemedi; istenince yeniden denenecek:', optionalFailures.join(', '));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== SHELL_CACHE && key !== RUNTIME_CACHE && key !== SHARE_CACHE && !key.startsWith('yakit-takip-ocr-'))
        .map((key) => caches.delete(key))
    );
    try { await pruneSharedReceipt(); } catch (e) { console.warn('Paylaşım temizliği başarısız:', e); }
    await self.clients.claim();
  })());
});

function isNavigationRequest(request) {
  if (request.mode === 'navigate') return true;
  const accept = request.headers.get('accept') || '';
  return request.destination === '' && accept.includes('text/html');
}

async function handleNavigation(request) {
  try {
    // GitHub Pages/HTTP cache kaynaklı eski index.html yanıtını engelle.
    const response = await fetch(new Request(request, { cache: 'no-cache' }));
    if (response && response.ok) {
      const cache = await caches.open(SHELL_CACHE);
      // Tek sayfa uygulaması: her başarılı gezinmeyi kabuk olarak sakla.
      await cache.put('./index.html', response.clone());
    }
    return response;
  } catch (err) {
    const cached =
      (await caches.match(request)) ||
      (await caches.match('./index.html')) ||
      (await caches.match('./'));
    if (cached) return cached;
    return new Response(
      '<!doctype html><html lang="tr"><meta charset="utf-8"><title>Çevrimdışı</title><body style="font-family:system-ui;padding:2rem"><h1>Çevrimdışı</h1><p>Uygulama henüz önbelleğe alınmadı. İnternet bağlantısıyla bir kez açın.</p></body></html>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

async function handleStatic(request) {
  // Önce mevcut sürümün shell önbelleğine bak. caches.match(request)
  // tüm önbellekleri taradığı için eski runtime girdisi yeni shell dosyasını
  // gölgeleyebiliyordu (settings.js 12.9.5 olarak kalıyordu).
  const shellCache = await caches.open(SHELL_CACHE);
  const shellCached = await shellCache.match(request);
  if (shellCached) return shellCached;
  const runtimeCache = await caches.open(RUNTIME_CACHE);
  const runtimeCached = await runtimeCache.match(request);
  if (runtimeCached) return runtimeCached;
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    return new Response('', { status: 504, statusText: 'Gateway Timeout (offline)' });
  }
}

// v11.1: Web Share Target — başka uygulamadan paylaşılan fiş fotoğrafını
// geçici olarak cihaz önbelleğine koyar ve uygulamayı ?shared=1 ile açar.
// Fotoğraf hiçbir sunucuya gönderilmez; uygulama okuduktan sonra silinir.
async function handleShareTarget(request) {
  try {
    const form = await request.formData();
    let file = form.get('receipt');
    if (!file || typeof file.arrayBuffer !== 'function') {
      const files = form.getAll('receipt');
      file = files && files.length ? files[0] : null;
    }
    if (file && typeof file.arrayBuffer === 'function') {
      const buf = await file.arrayBuffer();
      const cache = await caches.open(SHARE_CACHE);
      await cache.put(SHARE_KEY, new Response(buf, {
        headers: {
          'Content-Type': file.type || 'image/jpeg',
          'X-File-Name': encodeURIComponent(file.name || 'fis.jpg'),
          'X-Shared-At': String(Date.now())
        }
      }));
    }
  } catch (e) { /* paylaşım okunamadı: uygulama normal açılır */ }
  return Response.redirect(new URL('./?shared=1', self.location.href).href, 303);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method === 'POST') {
    let purl;
    try { purl = new URL(request.url); } catch (e) { return; }
    if (purl.origin === self.location.origin && purl.searchParams.get('share') === 'receipt') {
      event.respondWith(handleShareTarget(request));
    }
    return;
  }
  if (request.method !== 'GET') return;
  if (request.headers.has('range')) return;

  let url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (isNavigationRequest(request)) {
    if (url.origin !== self.location.origin) return;
    event.waitUntil(pruneSharedReceipt().catch(() => {}));
    event.respondWith(handleNavigation(request));
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(handleStatic(request));
    return;
  }

  // Üçüncü taraf istekler (Photon, OSM tiles, Google Maps, Open-Meteo) ağa bırakılır.
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'GET_VERSION') {
    const port = event.ports && event.ports[0];
    if (port) port.postMessage({ version: CACHE_VERSION, shell: SHELL_CACHE, runtime: RUNTIME_CACHE });
  } else if (data.type === 'CLEAR_RUNTIME') {
    event.waitUntil(caches.delete(RUNTIME_CACHE));
  } else if (data.type === 'PRECACHE_OCR') {
    const port = event.ports && event.ports[0];
    event.waitUntil((async () => {
      try {
        const files = await precacheOcr();
        if (port) port.postMessage({ ok: true, files });
      } catch (err) {
        if (port) port.postMessage({ ok: false, error: String(err && err.message || err) });
      }
    })());
  } else if (data.type === 'OCR_STATUS') {
    const port = event.ports && event.ports[0];
    event.waitUntil((async () => {
      const cache = await caches.open(OCR_CACHE);
      let n = 0;
      for (const url of OCR_ASSETS) { if (await cache.match(url)) n++; }
      if (port) port.postMessage({ ready: n === OCR_ASSETS.length, cached: n, count: n, total: OCR_ASSETS.length });
    })());
  }
});

// Bildirime dokunulduğunda uygulamayı aç veya mevcut penceresine dön.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => client.url.startsWith(scope));
    if (existing) return existing.focus();
    return self.clients.openWindow(scope);
  })());
});
