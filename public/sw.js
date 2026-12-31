// Keeps the app's own files so it opens offline. It never stores or sends user data.
//
// The files depend on each other, so each page load uses one complete set: the
// newest when online, or the saved set when offline or after 3 seconds.
const CACHE = "liferig-v2";
const LATE = "liferig-v2-late"; // a full set that arrived too late; used on the next load
const WAIT_MS = 3000;
const FILES = [
  "./", "css/app.css", "liferig-data.js",
  "js/boot.js", "js/core.js", "js/debt-math.js", "js/debts.js", "js/ledger.js",
  "js/markdown.js", "js/daybook.js", "js/calendar.js", "js/home.js", "js/sample-data.js", "js/export-import.js", "js/sw-register.js",
  "fonts/OFL.txt", "fonts/atkinson-next-latin-ext.woff2", "fonts/atkinson-next-latin.woff2",
  "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "icon-mono-512.png"
];

// Every file, fully received. Fails as a whole if any one file fails.
function download() {
  return Promise.all(FILES.map(async (file) => {
    const r = await fetch(file, { cache: "no-cache" });
    if (!r.ok || r.redirected) throw new Error("Could not load " + file);
    await r.clone().arrayBuffer();
    return [file, r];
  }));
}
async function save(name, set) {
  const cache = await caches.open(name);
  await Promise.all(set.map(([file, r]) => cache.put(file, r)));
}
async function saved(request) {
  return (await caches.open(CACHE)).match(request, { ignoreVary: true });
}
// Switch to the set that finished downloading after the last page had opened.
async function useLateSet() {
  if (!(await caches.has(LATE))) return;
  const late = await caches.open(LATE);
  const set = await Promise.all(FILES.map(async (file) => [file, await late.match(file, { ignoreVary: true })]));
  if (set.every(([, r]) => r)) await save(CACHE, set);
  await caches.delete(LATE);
}

async function openPage(e) {
  const fresh = download();
  const set = await Promise.race([fresh.catch(() => null), new Promise((res) => setTimeout(() => res(null), WAIT_MS))]);
  try {
    if (set) {
      await save(CACHE, set);
      await caches.delete(LATE);
    } else {
      await useLateSet();
      e.waitUntil(fresh.then((late) => save(LATE, late)).catch(() => {}));
    }
  } catch (err) {
    // Storage is full or blocked: drop the partial set and load from the network.
    await caches.delete(CACHE).catch(() => {});
    return fetch(e.request);
  }
  return (await saved("./")) || fetch(e.request);
}

self.addEventListener("install", (e) => {
  e.waitUntil(download().then((set) => save(CACHE, set)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  // Remove caches left by earlier names/versions of the app.
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => /^(life-os|arda-wallet|liferig)-/.test(k) && k !== CACHE && k !== LATE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  if (e.request.mode === "navigate") {
    const home = new URL("./", location.href).pathname, path = new URL(e.request.url).pathname;
    if (path === home || path === home + "index.html") e.respondWith(openPage(e));
    return;
  }
  e.respondWith(saved(e.request).catch(() => null).then((r) => r || fetch(e.request)));
});
