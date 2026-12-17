// Offline-first service worker + Firebase Cloud Messaging (push). Bump CACHE when you ship a new build.
try {
  importScripts('https://www.gstatic.com/firebasejs/11.4.0/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/11.4.0/firebase-messaging-compat.js');
  firebase.initializeApp({
    apiKey: 'AIzaSyBkUsyV53AURyFtoH_m3gNG6T7uB64hync',
    authDomain: 'gen-lang-client-0369961986.firebaseapp.com',
    projectId: 'gen-lang-client-0369961986',
    messagingSenderId: '514540425834',
    appId: '1:514540425834:web:0575d3777fa1561b79b013'
  });
  firebase.messaging(); // FCM shows notification payloads automatically when the app is closed
} catch (err) { /* offline install: push simply stays off until next online load */ }

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = (e.notification.data && (e.notification.data.FCM_MSG && e.notification.data.FCM_MSG.notification && e.notification.data.FCM_MSG.notification.click_action)) || self.registration.scope;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return clients.openWindow(target);
  }));
});
const CACHE = 'sunlit-v2';
const CORE = ['./', './index.html', './manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Never cache update feed or Firebase/Google/auth traffic: always live.
  if (url.pathname.endsWith('update.json') || url.hostname !== self.location.hostname) return;

  // Network-first (fresh when online), fall back to cache when offline.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
  );
});
