// Only public shells, build assets, named illustrations and approved covers
// may use Cache Storage. Private data lives in IndexedDB.
const prefix = "bangumi-journal-shell-";
const version = "1.6.0";
const cacheName = prefix + version;
const covers = "bangumi-journal-covers-v2";
const fallback = "/offline.html";
const artwork = "/art/login-station.webp";
const banners = new Set([
  "/art/cherry-street.webp",
  "/art/coastal-train.webp",
  "/art/starlit-lake.webp",
  "/art/ginkgo-avenue.webp",
  "/art/room.webp",
  "/art/manga-green.webp",
  "/art/novel-green.webp",
  "/art/manga-red.webp",
  "/art/novel-red.webp",
  "/art/manga-blue.webp",
  "/art/novel-blue.webp",
  "/art/manga-purple.webp",
  "/art/novel-purple.webp",
  "/art/manga-yellow.webp",
  "/art/novel-yellow.webp",
]);
const pages = new Set([
  "/library",
  "/calendar",
  "/dashboard",
  "/settings",
  "/guest",
  "/guest/calendar",
  "/guest/dashboard",
  "/guest/settings",
]);
const anonymous = { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" };
function assetPath(url) {
  return url.origin === self.location.origin &&
    !url.search &&
    /^\/_next\/static\/(?:chunks|css|media)\/[\w./%~-]+\.(js|css|woff2?)$/.test(url.pathname)
    ? url.pathname
    : null;
}

async function prepare(cache) {
  const resources = new Set([artwork]);
  const documents = await Promise.all(
    [...pages].map(async (path) => {
      const response = await fetch(path, { ...anonymous, cache: "no-store" });
      if (
        !response.ok ||
        response.headers.get("X-Journal-Shell") !== "public-v1" ||
        !response.headers.get("Content-Type")?.includes("text/html") ||
        /private|no-store/i.test(response.headers.get("Cache-Control") || "")
      )
        throw Error("Public shell unavailable");
      const html = await response.clone().text();
      for (const match of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)) {
        const asset = assetPath(new URL(match[1], self.location.origin));
        if (asset) resources.add(asset);
      }
      return [path, response];
    }),
  );
  await Promise.all(
    [...resources].map(async (path) => {
      if (!(await cache.match(path))) await cache.add(new Request(path, anonymous));
    }),
  );
  // Commit documents only after their scripts and styles can boot offline.
  await Promise.all(documents.map(([path, response]) => cache.put(path, response)));
}
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      await cache.add(new Request(fallback, { ...anonymous, cache: "reload" }));
      await prepare(cache);
      await self.skipWaiting();
    })(),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith(prefix) && k !== cacheName).map((k) => caches.delete(k)),
      );
      if (keys.includes("bangumi-journal-covers-v1"))
        await caches.delete("bangumi-journal-covers-v1").catch(() => {});
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (!event.source?.url) return;
  const source = new URL(event.source.url);
  if (source.origin !== self.location.origin) return;
  const port = event.ports?.[0];
  if (event.data?.type === "version") {
    port?.postMessage({ version });
    // The app checks the version at startup and on controllerchange. Warm
    // optional art after activation and retry missing files on the next visit.
    if (pages.has(source.pathname)) event.waitUntil(warmBanners());
    return;
  }
  if (!pages.has(source.pathname)) return;
  // Only the image element can detect an opaque 404 or a decoding failure.
  if (event.data?.type === "broken-cover" && typeof event.data.url === "string") {
    let url;
    try { url = new URL(event.data.url); } catch { return; }
    if (isCover(url))
      event.waitUntil(caches.open(covers).then((cache) => cache.delete(url.href)).catch(() => {}));
    return;
  }
  if (event.data?.type === "refresh-shell") {
    event.waitUntil(warmBanners());
    event.waitUntil(
      (async () => {
        await prepare(await caches.open(cacheName));
        await caches.delete(covers);
      })().then(
        () => port?.postMessage({ ok: true, version }),
        () => port?.postMessage({ ok: false }),
      ),
    );
  }
  if (
    event.data?.type === "prepare-guest" &&
    source.pathname.startsWith("/guest") &&
    Array.isArray(event.data.assets) &&
    event.data.assets.length <= 256
  ) {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(cacheName);
        await Promise.all(
          event.data.assets.map(async (raw) => {
            if (typeof raw !== "string") return;
            const path = assetPath(new URL(raw, self.location.origin));
            if (path && !(await cache.match(path))) await cache.add(new Request(path, anonymous));
          }),
        );
      })().catch(() => {}),
    );
  }
});

async function banner(path, preload = false) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(path);
  if (hit) return hit;
  const response = await fetch(path, {
    ...anonymous,
    priority: preload ? "low" : "auto",
  }).catch(() => null);
  if (
    response?.status === 200 &&
    /^image\/webp\b/i.test(response.headers.get("Content-Type") || "") &&
    !/private|no-store/i.test(response.headers.get("Cache-Control") || "")
  ) {
    await cache.put(path, response.clone()).catch(() => {});
    return response;
  }
  // A failed fetch must never cache the fallback under the requested theme.
  return (await cache.match(artwork)) || Response.error();
}

let warming;
function warmBanners() {
  // Prioritize the landing scene and avoid saturating slow mobile connections.
  const pending=["/art/room.webp",...[...banners].filter(path=>path!=="/art/room.webp")];
  const load=async()=>{for(let path; (path=pending.shift());)await banner(path,true).catch(()=>{});};
  warming ??= Promise.allSettled([load(),load(),load()]).finally(() => {
    warming = undefined;
  });
  return warming;
}

async function publicAsset(path, req) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(path);
  if (cached) return cached;
  // Some modules (charts and ZIP export) are split into on-demand chunks.
  const response = await fetch(req, anonymous);
  if (response.ok) await cache.put(path, response.clone()).catch(() => {});
  return response;
}
function isCover(url) {
  return (
    !url.username && !url.password &&
    ["https://lain.bgm.tv", "https://bgm.tv"].includes(url.origin) &&
    /^\/(?:r\/\d{1,4}\/)?pic\/cover\/[a-z]\/[\w/.-]+\.(jpg|jpeg|png|webp)$/i.test(url.pathname) &&
    (!url.search || /^\?v=\d+$/.test(url.search))
  );
}
async function cover(url) {
  let cache;
  try {
    cache = await caches.open(covers);
    const hit = await cache.match(url);
    if (hit) return hit;
  } catch { /* Cache Storage can be disabled or full. Still load the image. */ }
  // Cross-origin no-cors requests require redirect:follow even without a redirect.
  // Retain the URL allowlist, worker CSP, anonymous credentials and no referrer.
  const response = await fetch(url, { ...anonymous, mode: "no-cors", redirect: "follow" });
  if (cache && (response.ok || response.type === "opaque")) {
    try {
      await cache.put(url, response.clone());
      // Opaque cross-origin responses have a high browser quota cost.
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - 24)).map((k) => cache.delete(k)));
    } catch {}
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (
    req.destination === "image" && req.mode === "no-cors" && isCover(url)
  ) {
    event.respondWith(cover(url.href));
    return;
  }
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.searchParams.has("_rsc") ||
    req.headers?.has("RSC")
  )
    return;
  if (req.mode !== "navigate") {
    if (!url.search && banners.has(url.pathname))
      event.respondWith(banner(url.pathname));
    else if (assetPath(url) || (!url.search && url.pathname === artwork))
      event.respondWith(publicAsset(url.pathname, req));
    return;
  }
  if (url.pathname.startsWith("/_next/")) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName);
      if (!url.search && pages.has(url.pathname)) {
        const page = await cache.match(url.pathname);
        if (page) return page;
      }
      try {
        return await fetch(req);
      } catch {
        return (await cache.match(fallback)) || Response.error();
      }
    })(),
  );
});
