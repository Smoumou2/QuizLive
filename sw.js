// Cache hors-ligne : chargement instantané à la 2e visite
const V = "ql-7b08a560";
const PRECACHE = ["./","./index.html","./config.js","./app-MAAUTJLE.js","./c-DNELTK6H.js","./c-ENPB3ASL.js","./c-GIENCWTP.js","./c-UHOIUR5D.js","./c-VWXEMOOR.js","./manifest.webmanifest","./icon-192.png"];
self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(V).then((c) => c.addAll(PRECACHE)).catch(() => {}));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // Firebase passe toujours par le réseau
  const fresh = req.mode === "navigate" || url.pathname.endsWith("/config.js") || url.pathname.endsWith("/");
  if (fresh) {
    // page et config : réseau d'abord, cache si pas de réseau
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(V).then((ca) => ca.put(req, c)); return r; }).catch(() => caches.match(req).then((m) => m || caches.match("./"))));
    return;
  }
  // fichiers versionnés (app-xxxx.js, images) : cache d'abord
  e.respondWith(caches.match(req).then((m) => m || fetch(req).then((r) => { if (r.ok) { const c = r.clone(); caches.open(V).then((ca) => ca.put(req, c)); } return r; })));
});
