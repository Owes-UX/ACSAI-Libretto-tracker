// ACSAI Grades service worker.
// Keeps the app openable when the site or the network is down.
// Network first: online, you always get the newest version; the saved copy is only a fallback.
// Only same-site app files are handled. Supabase requests always go straight to the network.
const CACHE = "acsai-shell-v1";
const PAGE = "/index.html";
const ASSETS = ["/app.js", "/vendor/supabase.js", "/fonts/SchibstedGrotesk-Variable.woff2"];

// Never save the maintenance page as if it were the app.
async function isMaintenance(res) {
  try { return (await res.clone().text()).includes('data-page="maintenance"'); }
  catch (e) { return true; }
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try { await cache.addAll(ASSETS); } catch (e) { /* saved on a later visit instead */ }
    try {
      const res = await fetch(PAGE, { cache: "no-cache" });
      if (res.ok && !(await isMaintenance(res))) await cache.put(PAGE, res);
    } catch (e) { /* offline during install: saved on a later visit */ }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isPage = req.mode === "navigate";
  const key = isPage
    ? (url.pathname === "/" || url.pathname === "/index.html" ? PAGE : null)
    : (ASSETS.includes(url.pathname) ? url.pathname : null);
  if (!key) return; // 404.html, maintenance.html and anything else: left to the browser

  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && !(isPage && await isMaintenance(res))) {
        const cache = await caches.open(CACHE);
        await cache.put(key, res.clone());
      }
      return res;
    } catch (err) {
      const saved = await caches.match(key);
      if (saved) return saved;
      throw err;
    }
  })());
});
