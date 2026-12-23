// Offline navigation uses only the loaded application shell. Never intercept the API.
const shell = "studio-monitor-v1";

function asset(path) {
  return /^\/assets\/[\w.-]+\.(js|css)$/.test(path);
}

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
  if (!Array.isArray(event.data)) return;
  const paths = event.data.filter((path) => typeof path === "string" && asset(path)).slice(0, 32);
  event.waitUntil(
    (async () => {
      const cache = await caches.open(shell);
      const files = ["/", ...new Set(paths)];
      await cache.addAll(files);
      for (const key of await cache.keys()) {
        if (!files.includes(new URL(key.url).pathname)) await cache.delete(key);
      }
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.search ||
    (url.pathname !== "/" && !asset(url.pathname))
  )
    return;
  event.respondWith(
    fetch(request).catch(async () => {
      const cache = await caches.open(shell);
      return (await cache.match(url.pathname)) || Response.error();
    }),
  );
});
