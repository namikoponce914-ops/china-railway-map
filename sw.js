"use strict";

// CacheStorage is shared by every repository on the same Pages origin.
const scope = new URL(self.registration.scope);
const prefix = "railway-map:" + scope.pathname + ":";
const version = prefix + "1f9cf7a69352cf48";
const assets = [
  "./data/rail.json",
  "./style.css",
  "./vendor/maplibre-gl.js",
  "./vendor/maplibre-gl.css",
  "./map.js",
  "./decode.js",
  "./register.js",
  "./data/adapters/ai.js",
  "./app.js",
  "./routes.js",
  "./index.html",
  "./icons/icon-192.svg",
  "./icons/icon-512.svg",
  "./icons/maskable-512.svg",
  "./manifest.webmanifest"
].map(path => new URL(path, scope).href);
const index = new URL("./index.html", scope).href;

self.addEventListener("install", event => {
  event.waitUntil(caches.open(version).then(cache =>
    cache.addAll(assets.map(url => new Request(url, {cache: "reload"})))));
});

// Allow old tabs to finish with their own version before removing its cache.
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== version)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== scope.origin) return;
  url.search = "";
  const key = url.href === scope.href ? index : url.href;
  if (!assets.includes(key)) return;
  event.respondWith(caches.open(version).then(async cache =>
    (await cache.match(key)) || fetch(request)));
});
