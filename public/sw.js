// Keeps the app's own files so it opens offline. It never stores or sends user data.
const CACHE = "liferig-v1";
const FILES = ["./", "liferig-data.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "icon-mono-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  // Remove caches left by earlier names/versions of the app.
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => /^(life-os|arda-wallet|liferig)-/.test(k) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  const page = e.request.mode === "navigate";
  const key = page ? "./" : e.request;
  // Newest version when online; the saved copy when offline or after 3 seconds
  const fresh = fetch(e.request).then((r) => {
    if (r.ok && !r.redirected) { const copy = r.clone(); return caches.open(CACHE).then((c) => c.put(key, copy)).then(() => r); }
    return r;
  });
  e.respondWith((async () => {
    const saved = await caches.match(key);
    if (!saved) return fresh;
    const wait = new Promise((res) => setTimeout(() => res(saved), 3000));
    return Promise.race([fresh.catch(() => saved), wait]);
  })());
  e.waitUntil(fresh.catch(() => {}));
});
