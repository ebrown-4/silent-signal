/*
 * Silent Signal - Service Worker
 *
 * Caches the application shell (pages, CSS, JavaScript, fonts, icons, and
 * the Firebase SDK files) so the app opens offline.
 *
 * What is NOT cached here: Firestore data, Firebase Authentication
 * requests, and anything from another website. Those requests go straight
 * to the network. Private reports are kept in IndexedDB instead (js/data.js).
 */

// Versioned cache name - bump this when app shell files change
const CACHE_VERSION = 'v11';
const CACHE_NAME = 'silent-signal-' + CACHE_VERSION;

// Application shell: the files needed to open and run the app
const APP_SHELL = [
  './',
  './index.html',
  './submit.html',
  './signin.html',
  './post.html',
  './about.html',
  './offline.html',
  './css/style.css',
  './js/app.js',
  './js/session.js',          // sign-in state for every page
  './js/reports.js',          // report forms, lists, and sync messages
  './js/data.js',             // IndexedDB storage and sync
  './js/firebase.js',         // Firebase App, Auth, and Firestore setup
  './js/firebase-config.js',  // Firebase project settings (public web config)
  './manifest.json',
  './vendor/materialize.min.css',
  './vendor/materialize.min.js',
  './vendor/material-icons.css',
  './vendor/material-icons.woff2',
  './vendor/fonts.css',
  './vendor/fonts/23cb87eb0ddc.woff2',
  './vendor/fonts/3191af27b777.woff2',
  './vendor/fonts/36024e18f843.woff2',
  './vendor/fonts/48b69c5b8e64.woff2',
  './vendor/fonts/6fdfd6d23cb8.woff2',
  './vendor/fonts/93d4e61776cf.woff2',
  './vendor/fonts/9eac082ba4db.woff2',
  './vendor/fonts/a6b4ec26bf25.woff2',
  './vendor/fonts/cac1056b00eb.woff2',
  './vendor/fonts/d6e3c35b34cb.woff2',
  './vendor/fonts/ea4b831bbe9f.woff2',
  './icons/icon-96.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './vendor/firebase/firebase-app.js',
  './vendor/firebase/firebase-auth.js',
  './vendor/firebase/firebase-firestore.js'
];

// Only these kinds of same-origin files may be added to the cache later
const STATIC_DESTINATIONS = ['style', 'script', 'font', 'image', 'manifest'];

// Install: download a fresh copy of every app shell file into the new cache.
// If any file fails, installation fails and the old version keeps running.
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // cache: 'reload' skips the browser's HTTP cache so the new version
      // never stores an old copy of a file
      await cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' })));
      console.log('[Silent Signal SW] App shell cached:', CACHE_NAME);

      // The very first install can take over right away. Updates wait in
      // the "waiting" state until the user chooses Refresh.
      if (!self.registration.active) {
        await self.skipWaiting();
      }
    })()
  );
});

// The page sends this when the user clicks Refresh on the update banner
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Activate: delete old Silent Signal caches only after the new one is ready
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const oldCaches = keys.filter((key) => key.startsWith('silent-signal-') && key !== CACHE_NAME);
      await Promise.all(oldCaches.map((key) => caches.delete(key)));
      if (oldCaches.length) console.log('[Silent Signal SW] Old caches removed:', oldCaches);
      await self.clients.claim();
    })()
  );
});

// Fetch: app shell files come from the cache first, then the network.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  // Firestore, Firebase Authentication, and other websites are never
  // handled or cached here, so tokens and private data stay out of
  // Cache Storage.
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(handlePage(request));
    return;
  }

  event.respondWith(handleFile(request));
});

// Pages: use the cached copy (ignoring ?id= style query strings),
// fall back to the network, then to the offline page.
async function handlePage(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) return response;
    return (await cache.match('./offline.html')) || response;
  } catch (error) {
    return (await cache.match('./offline.html')) ||
      new Response('Offline', { status: 503, statusText: 'Offline' });
  }
}

// Files: cache first. Static files we didn't pre-cache (for example a new
// image) are saved for next time. Nothing else is stored.
async function handleFile(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic' && STATIC_DESTINATIONS.includes(request.destination)) {
      cache.put(request, response.clone()).catch((error) => {
        console.warn('[Silent Signal SW] Could not cache file:', request.url, error);
      });
    }
    return response;
  } catch (error) {
    console.warn('[Silent Signal SW] Offline and not cached:', request.url);
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  }
}
