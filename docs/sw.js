// Keeps a copy of the app on the phone so that it opens without a connection.
// Raise VERSION with every change to the app, otherwise phones keep the old copy.
const VERSION = "6";
const PREFIX = "sydney-finance-tracker-";
const CACHE = PREFIX + VERSION;
const FILES = ["./", "style.css", "app.js", "logic.js", "manifest.webmanifest", "icons/icon-192-2.png", "icons/icon-512-2.png", "icons/maskable-512-2.png", "icons/apple-touch-icon-2.png"];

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
