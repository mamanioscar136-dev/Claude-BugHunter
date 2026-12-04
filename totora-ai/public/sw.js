// Service worker mínimo: navegación network-first con página offline.
const CACHE = "totora-v1";
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/icons/icon.svg", "/icons/icon-192.png"])));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).catch(() => new Response(
        "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><body style='background:#0b0f14;color:#e6edf5;font-family:system-ui;padding:2rem'><h1>TOTORA AI</h1><p>Sin conexión. El agente sigue trabajando en el servidor; vuelve a intentarlo cuando tengas red.</p>",
        { headers: { "content-type": "text/html; charset=utf-8" } },
      )),
    );
    return;
  }
  if (new URL(req.url).pathname.startsWith("/icons/")) {
    e.respondWith(caches.match(req).then((r) => r || fetch(req)));
  }
});
