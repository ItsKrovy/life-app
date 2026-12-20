/* Life offline cache. Keep the name in sync with src/lib/offline.ts */
const CACHE = "life-offline-v4";
const SHELL_PATH = "/__life_shell";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (const path of ["/", "/login", "/manifest.webmanifest", "/favicon.ico"]) {
        try {
          const res = await fetch(path, { credentials: "same-origin" });
          if (res.ok && !res.headers.get("Cache-Control")?.includes("no-store")) {
            await cache.put(path, res.clone());
            if (path === "/") await cache.put(SHELL_PATH, res.clone());
          }
        } catch {
          // First visit may not have every URL yet; runtime + page warm fill the rest.
        }
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("life-offline-") && key !== CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    void self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_serverFn")) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/workspace" || url.pathname.startsWith("/life-private/")) return;
  if (request.headers.get("x-tsr-serverFn") === "true") return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigate(request, url));
    return;
  }

  if (isCacheableAsset(url)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});

function isCacheableAsset(url) {
  return (
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/icons/") ||
    /\.(?:js|css|woff2?|ttf|otf|png|jpe?g|gif|svg|ico|webp|webmanifest)$/i.test(
      url.pathname
    )
  );
}

async function networkFirstNavigate(request, url) {
  try {
    const response = await fetch(request);
    if (response.ok && !response.headers.get("Cache-Control")?.includes("no-store")) {
      const cache = await caches.open(CACHE);
      await cache.put(request, response.clone());
      if (url.pathname === "/" || url.pathname === "") {
        await cache.put(SHELL_PATH, response.clone());
      } else {
        const existing = await cache.match(SHELL_PATH);
        if (!existing) await cache.put(SHELL_PATH, response.clone());
      }
    }
    return response;
  } catch {
    const cache = await caches.open(CACHE);
    const exact = await cache.match(request, { ignoreSearch: true });
    if (exact) return exact;
    const root = await cache.match("/");
    if (root) return root;
    const shell = await cache.match(SHELL_PATH);
    if (shell) return shell;
    return new Response("Life сүлжээгүй байна. Энэ хуудсыг төхөөрөмжид хадгалаагүй байна.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) void cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || network;
}
