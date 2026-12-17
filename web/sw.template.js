/* Portable Calculator Tool — Atomic SHA-256 Offline Service Worker */
const CACHE_PREFIX = "pcalc:" + self.registration.scope + ":";
const CACHE_NAME = CACHE_PREFIX + "__PCALC_CACHE_NAME__";
const ASSETS = new Map(__PCALC_ASSETS__.map(([path, digest]) =>
  [new URL(path, self.registration.scope).href, "sha256-" + digest]));

function asset(url) {
  // A server can return an older file with HTTP 200 during a deployment.
  // Check the actual bytes before offering the new version to a user.
  return new Request(url, { integrity: ASSETS.get(url), cache: "reload" });
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      await cache.addAll(Array.from(ASSETS.keys(), asset));
    } catch (error) {
      // addAll is one transaction. Remove only an empty, failed installation.
      if (!(await cache.keys()).length) await caches.delete(CACHE_NAME);
      throw error;
    }
  })());
});

self.addEventListener("message", event => {
  if (event.data !== "pcalc-activate-saved" || !event.source) return;
  event.waitUntil((async () => {
    const clients = (await self.clients.matchAll({ type: "window", includeUncontrolled: true }))
      .filter(client => client.url.startsWith(self.registration.scope));
    if (clients.some(client => client.id !== event.source.id)) {
      event.source.postMessage("pcalc-other-tabs");
      return;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Chapter anchors and workspace deep links still load the same local files.
  url.search = "";
  url.hash = "";
  // The launcher and an explicit index.html share one verified copy.
  const key = url.href === self.registration.scope ? new URL("index.html", url).href : url.href;
  if (!ASSETS.has(key)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(key);
    if (cached) return cached;
    // Storage can evict a file. Never fill the gap with a different build.
    const response = await fetch(asset(key));
    if (response.ok) {
      try { await cache.put(key, response.clone()); }
      catch { /* A full cache must not prevent online use. */ }
    }
    return response;
  })());
});
