// Keeps a copy of the app on the phone so that it opens without a connection.
// Raise VERSION with every change to the app, otherwise phones keep the old copy.
const VERSION = "1";
const PREFIX = "sydney-finance-tracker-";
const CACHE = PREFIX + VERSION;
const FILES = ["./", "style.css", "app.js", "logic.js", "manifest.webmanifest", "fonts/bricolage.woff2", "fonts/plex-400.woff2", "fonts/plex-600.woff2", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  const key = e.request.mode === "navigate" ? "./" : e.request;
  e.respondWith(caches.open(CACHE).then((c) => c.match(key)).then((hit) => hit || fetch(e.request)));
});
