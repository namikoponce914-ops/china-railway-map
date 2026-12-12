"use strict";

// CacheStorage is shared by every repository on the same Pages origin.
const scope = new URL(self.registration.scope);
const prefix = "railway-map:" + scope.pathname + ":";
const version = prefix + "f084530462ca2d28";
const assets = new Map(Object.entries({
  "./data/rail-core.json": "sha256-efwWpFWySDClEFfn9mavnZutrwGgs1QYF7cnCXNs0w0=",
  "./data/rail-stations.json": "sha256-Zexfp6xsRbT6dTz00zRimBKuW4AOFxw+ObKujfe8aSQ=",
  "./data/rail-fare-tables.json": "sha256-uH7oF/MXLvXyv3O0yxN7bgPP6WgZ8KOQDHKz5LvmHjc=",
  "./data/rail-trips-01.json": "sha256-1J72L3/v0NU3ogXuSXn8Abd9UIwd6KzsXjzUVHKlIYk=",
  "./data/rail-trips-02.json": "sha256-iJpmjk62Q7fMHekRfZpttvZJwzkTQrFgJU/5GdHQ2mI=",
  "./data/rail-trips-03.json": "sha256-1tTPhYRzMJdmg+30xDX/WxNkaNdhwQgNao9LKBAmJqU=",
  "./data/rail-pairs-01.json": "sha256-nj59qUDWoEg14bzejxEUGxkw1uEqNLcrnul2PHuegA8=",
  "./data/rail-pairs-02.json": "sha256-8ivcOgbJRizadaoALH2kjTGPfy+0EXts3zbZKnLjPm4=",
  "./data/rail-rows-01.json": "sha256-rHUOeLtHj0mr8T9m8GV+QKEMKOPSzIwo4ajLYpaCkqE=",
  "./data/rail-rows-02.json": "sha256-S5NLdXFwLU3uEmB4YFTZbPNmQ1t1e3liugWeAlKR6xQ=",
  "./style.css": "",
  "./vendor/maplibre-gl.js": "",
  "./vendor/maplibre-gl.css": "",
  "./map.js": "",
  "./decode.js": "",
  "./register.js": "",
  "./data/adapters/ai.js": "",
  "./app.js": "",
  "./routes.js": "",
  "./index.html": "",
  "./icons/icon-192.svg": "",
  "./icons/icon-512.svg": "",
  "./icons/maskable-512.svg": "",
  "./manifest.webmanifest": ""
}).map(([path, integrity]) =>
  [new URL(path, scope).href, integrity]));
const index = new URL("./index.html", scope).href;

self.addEventListener("install", event => {
  event.waitUntil(caches.open(version).then(cache =>
    cache.addAll(Array.from(assets, ([url, integrity]) =>
      new Request(url, {cache: "reload", integrity})))));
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
  if (!assets.has(key)) return;
  event.respondWith(caches.open(version).then(async cache =>
    (await cache.match(key)) || fetch(request)));
});
