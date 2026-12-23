// Keeps a copy of the app on the phone so that it opens without a connection.
// Raise VERSION with every change to the app, otherwise phones keep the old copy.
const VERSION = "9";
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
  // iOS only offers "Add All" for a calendar file that comes from a web address. The app puts the file in this cache
  // and opens the address, so the payments never leave the phone.
  if (e.request.url.endsWith("/payment-reminders.ics")) {
    e.respondWith(caches.open("payment-reminders").then((c) => c.match("payment-reminders.ics")).then((hit) => hit || Response.redirect("./")));
    return;
  }
  const key = e.request.mode === "navigate" ? "./" : e.request;
  e.respondWith(caches.open(CACHE).then((c) => c.match(key)).then((hit) => hit || fetch(e.request)));
});
