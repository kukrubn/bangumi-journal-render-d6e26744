// Only anonymous guest shells, their compiled assets and the public offline page are cached.
const prefix = "bangumi-journal-shell-";
const cacheName = prefix + "v2";
const fallback = "/offline.html";
const guestArtwork = "/art/login-station.webp";
const guestPages = new Set(["/guest", "/guest/calendar", "/guest/dashboard", "/guest/settings"]);
function assetPath(url) {
  return url.origin === self.location.origin && !url.search &&
    /^\/_next\/static\/(?:chunks|css|media)\/[\w./%~-]+\.(js|css|woff2?)$/.test(url.pathname)
      ? url.pathname : null;
}

let preparing;
let lastPrepared = 0;
async function prepareGuest(loaded) {
  const cache = await caches.open(cacheName);
  const resources = new Set([guestArtwork]);
  for (const raw of loaded) {
    if (typeof raw !== "string") continue;
    const asset = assetPath(new URL(raw, self.location.origin));
    if (asset) resources.add(asset);
  }
  // Stage the dependencies before committing the guest HTML for this build.
  const documents = await Promise.all([...guestPages].map(async path => {
    const response = await fetch(path, { credentials: "omit", redirect: "error", cache: "no-cache" });
    if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html") ||
        /private|no-store/i.test(response.headers.get("Cache-Control") || ""))
      throw Error("Guest shell unavailable");
    const html = await response.clone().text();
    for (const match of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)) {
      const asset = assetPath(new URL(match[1], self.location.origin));
      if (asset) resources.add(asset);
    }
    return [path, response];
  }));
  await Promise.all([...resources].map(async path => {
    if (await cache.match(path)) return;
    await cache.add(new Request(path, { credentials: "omit", redirect: "error" }));
  }));
  await Promise.all(documents.map(([path, response]) => cache.put(path, response)));
  lastPrepared = Date.now();
}
self.addEventListener("message", event => {
  if (event.data?.type !== "prepare-guest" || !event.source?.url ||
      !Array.isArray(event.data.assets) || event.data.assets.length > 256) return;
  const source = new URL(event.source.url);
  if (source.origin !== self.location.origin || !guestPages.has(source.pathname)) return;
  if (Date.now() - lastPrepared < 60000) return;
  preparing ??= prepareGuest(event.data.assets).finally(() => { preparing = undefined; });
  event.waitUntil(preparing.catch(() => {}));
});

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      await cache.add(
        new Request(fallback, { cache: "reload", credentials: "omit", redirect: "error" }),
      );
      await self.skipWaiting();
    })(),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(prefix) && key !== cacheName)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === "GET" && req.mode !== "navigate" && (assetPath(url) ||
      (url.origin === self.location.origin && !url.search && url.pathname === guestArtwork))) {
    event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(url.pathname)) || fetch(req)));
    return;
  }
  if (
    req.method !== "GET" ||
    req.mode !== "navigate" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") || url.searchParams.has("_rsc") || req.headers?.has("RSC") ||
    url.pathname.startsWith("/_next/")
  )
    return;
  event.respondWith(
    (async () => {
      try {
        return await fetch(req);
      } catch {
        const cache = await caches.open(cacheName);
        if (!url.search && guestPages.has(url.pathname)) {
          const page = await cache.match(url.pathname);
          if (page) return page;
        }
        return (await cache.match(fallback)) || Response.error();
      }
    })(),
  );
});
