"use strict";

// CacheStorage is shared by every repository on the same Pages origin.
const scope = new URL(self.registration.scope);
const prefix = "railway-map:" + scope.pathname + ":";
const version = prefix + "2e95c3fd4a7826cd";
const assets = new Map(Object.entries({
  "./data/rail-core.json": "sha256-xJBdhKvg7qnyTTmXw6ln+Di487lKsOClY+0d7rNlCpU=",
  "./data/rail-stations.json": "sha256-Zexfp6xsRbT6dTz00zRimBKuW4AOFxw+ObKujfe8aSQ=",
  "./data/rail-fare-tables.json": "sha256-WDETokvdzW1wprNgQOOev4VLzPs44nWkaQ/jDn+NCX0=",
  "./data/rail-trips-01.json": "sha256-1J72L3/v0NU3ogXuSXn8Abd9UIwd6KzsXjzUVHKlIYk=",
  "./data/rail-trips-02.json": "sha256-iJpmjk62Q7fMHekRfZpttvZJwzkTQrFgJU/5GdHQ2mI=",
  "./data/rail-trips-03.json": "sha256-1tTPhYRzMJdmg+30xDX/WxNkaNdhwQgNao9LKBAmJqU=",
  "./data/rail-pairs-01.json": "sha256-jALdiRYXw92t1irhXkMtrL/ssFbYIJYSLW5JBFSL7lw=",
  "./data/rail-pairs-02.json": "sha256-ZkT4dyLX7IUGN4shcR6xx8v9EPoCZPjxn/0uha0uA64=",
  "./data/rail-rows-01.json": "sha256-RZ425soxOUvo5UIgRVRgqf36ESfHUMRufm7AYDpB2W0=",
  "./data/rail-rows-02.json": "sha256-h+JyQ3Z6DL/DRZLhBEYQoAxwley/51jPIyirQcrNU7s=",
  "./data/rail-rows-03.json": "sha256-KrcQmlj/YYvnohTzJiuOb1X+blcbt5bpNAy8fhk0gtM=",
  "./data/rail-rows-04.json": "sha256-vuXCFwushlVamwLg0gEqwiPRAcqyW0dz9r7EWFcW29c=",
  "./data/rail-rows-05.json": "sha256-gbY21UqYlxq1RbJnWDUf2EyTtr7HUo/aJmnWcUbOMog=",
  "./data/rail-rows-06.json": "sha256-dq1SepKPo1s9+oCaT4iHZZLcmW2WkfP25khYnJJZgZA=",
  "./data/rail-rows-07.json": "sha256-yurX+CgdKnmF0ZFdrWTVJtH2LhD0KtxJEu+ku0Y5tik=",
  "./data/rail-rows-08.json": "sha256-oT54T+2l5Yuxbc6uO24ZcKiWJUAqzPRF2q9UQQSMlAI=",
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
