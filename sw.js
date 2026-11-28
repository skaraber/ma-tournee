// Garde l'app disponible même avec un signal faible, et prend toujours la dernière version quand il y a du réseau.
const VERSION = "v17";
const SHELL = ["./", "index.html", "style.css", "app.js", "scanner.js", "parse.js", "history.js", "mapview.js", "voice.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];
const LIBS = ["unpkg.com", "cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", e => {
  // « reload » : copies fraîches, pas celles gardées par le navigateur
  e.waitUntil(caches.open("shell-" + VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))));
  self.skipWaiting();
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("shell-") && k !== "shell-" + VERSION).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (u.origin === location.origin) {
    // réseau d'abord (mises à jour), cache si pas de signal.
    // Une ouverture de page (« navigate ») ne peut pas être recopiée avec des options : on refait la requête par son adresse.
    const fresh = new Request(u.href, { cache: "no-cache", credentials: "same-origin" });
    const key = e.request.mode === "navigate" ? "index.html" : e.request;
    e.respondWith(fetch(fresh).then(r => {
      if (r.ok) { const c = r.clone(); caches.open("shell-" + VERSION).then(ca => ca.put(key, c)); }
      return r;
    }).catch(() => caches.match(key, { ignoreSearch: true }).then(r => r || caches.match("./"))));
  } else if (LIBS.includes(u.hostname)) {
    e.respondWith(caches.open("libs").then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok || r.type === "opaque") c.put(e.request, r.clone()); return r; })));
  }
});
