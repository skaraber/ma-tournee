// Garde l'app disponible même avec un signal faible.
const VERSION = "v9";
const SHELL = ["./", "index.html", "style.css", "app.js", "scanner.js", "parse.js", "history.js", "voice.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];
const LIBS = ["unpkg.com", "cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", e => { e.waitUntil(caches.open("shell-" + VERSION).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("shell-") && k !== "shell-" + VERSION).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (u.origin === location.origin) {
    // réseau d'abord (mises à jour), cache si pas de signal
    e.respondWith(fetch(e.request, { cache: "no-cache" }).then(r => { const c = r.clone(); caches.open("shell-" + VERSION).then(ca => ca.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
  } else if (LIBS.includes(u.hostname)) {
    e.respondWith(caches.open("libs").then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok || r.type === "opaque") c.put(e.request, r.clone()); return r; })));
  }
});
