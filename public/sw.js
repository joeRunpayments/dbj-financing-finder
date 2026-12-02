// Keeps a copy of the app on the phone so it opens and works with no signal.
//
// Network first, always: online, people get the newest version and the copy
// is refreshed as they go. Only when the network fails does the saved copy
// answer. Nothing personal is cached here: answers and photos live in the
// page's own storage (store.js), never in this cache.

const VERSION = 'dev'; // the deploy stamps the commit here
const CACHE = `financing-finder-${VERSION}`;
const SHELL = [
  './', 'index.html', 'officer.html', 'styles.css', 'rules.json',
  'app.js', 'officer.js', 'engine.js', 'case.js', 'dom.js', 'photos.js', 'store.js', 'speech.js',
  'privacy.html', 'privacy.js', 'desk.html', 'desk.js', 'desk-page.js', 'about.html', 'assist.js', 'config.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('financing-finder-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: 'no-store' });
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    } catch {
      // Offline: the exact file if we have it, else the same file under any version stamp.
      const cache = await caches.open(CACHE);
      return (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }))
        || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
    }
  })());
});
