"use strict";

const CACHE_VERSION = "team-bingo-v1-20261129-buttons-fixed-rosters";
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const ASSET_CACHE = `${CACHE_VERSION}-assets`;
const SHELL_FILES = [
  "./",
  "./index.html",
  "./monster-system.js?v=20260901-city-tower-balance-141",
  "./monster-pose-bounds.js",
  "./territory-equipment.js?v=20260901-city-tower-balance-141",
  "./territory-system.js",
  "./vendor/three/three.min.js",
  "./territory-map-3d.js?v=20260906-mode-lifecycle-1",
  "./territory-mode.js?v=20260906-mode-lifecycle-1",
  "./territory-mode.css",
  "./city-system.js?v=20260904-city-album-155",
  "./city-map-3d.js?v=20260906-mode-lifecycle-1",
  "./city-mode.js?v=20260904-city-album-155",
  "./city-mode.css?v=20260904-city-album-155",
  "./tower-system.js?v=20260901-city-tower-balance-141",
  "./life-board-system.js?v=20260906-life-board-6",
  "./life-mode.js?v=20260906-life-world-18",
  "./life-mode.css?v=20260906-life-board-10",
  "./images/life/avatars/poses/tofu-roll.png?v=20260905-nonhuman-3",
  "./images/life/avatars/poses/eda-roll.png?v=20260905-nonhuman-3",
  "./images/life/avatars/poses/jan-roll.png?v=20260905-nonhuman-3",
  "./images/life/avatars/poses/rima-roll.png?v=20260905-nonhuman-3",
  "./images/life/avatars/poses/kento-roll.png?v=20260905-nonhuman-3",
  "./images/life/avatars/poses/lickey-roll.png?v=20260905-nonhuman-3",
  "./tower-mode.js?v=20260906-mode-lifecycle-1",
  "./tower-mode.css?v=20260901-city-tower-balance-141",
  "./world-tournament.js",
  "./stats-match-history.js?v=20261129-buttons-fixed-rosters",
  "./world-tournament.css",
  "./monster-page.css",
  "./monster-battle.css",
  "./online/online-room.css",
  "./online/online-room.js?v=20261129-buttons-fixed-rosters",
  "./images/territory/strategy-map-backdrop-v2.png",
  "./images/territory/textures/stone-wall.png",
  "./images/territory/textures/roof-tiles.png",
  "./images/territory/textures/aged-wood.png",
  "./images/territory/textures/terrain-ground-v2.png",
  "./images/territory/textures/volcanic-basalt-v2.png",
  "./images/territory/textures/molten-lava-v2.png",
  "./images/territory/textures/evergreen-foliage-v2.png",
  "./images/territory/textures/ancient-stone-v2.png",
  "./images/monster-battle/arena.png",
  "./images/ui/team-bingo-logo.png",
  "./images/ui/bg-arena-stage.png",
  "./images/tower/tower-battle-hall.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => !key.startsWith(CACHE_VERSION)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function isVersionedAsset(url) {
  return /\.(?:png|jpe?g|webp|svg|mp3|wav|ogg)$/i.test(url.pathname);
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request, { cache: "no-cache" });
    if (response.ok && !request.url.includes("firebase-config.js")) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/audio/monster-battle/boss-bgm/")) {
    event.respondWith(networkFirst(request));
    return;
  }
  if (url.pathname.includes("/audio/territory/bgm/")) {
    event.respondWith(networkFirst(request));
    return;
  }
  if (url.pathname === "/" || url.pathname.endsWith("firebase-config.js") || url.pathname.endsWith("index.html") || url.pathname.endsWith("monster-system.js") || url.pathname.endsWith("territory-equipment.js") || url.pathname.endsWith("territory-system.js") || url.pathname.endsWith("territory-mode.js") || url.pathname.endsWith("territory-mode.css") || url.pathname.endsWith("city-system.js") || url.pathname.endsWith("city-map-3d.js") || url.pathname.endsWith("city-mode.js") || url.pathname.endsWith("city-mode.css") || url.pathname.endsWith("tower-system.js") || url.pathname.endsWith("tower-mode.js") || url.pathname.endsWith("tower-mode.css") || url.pathname.endsWith("life-board-system.js") || url.pathname.endsWith("life-mode.js") || url.pathname.endsWith("life-mode.css") || url.pathname.endsWith("world-tournament.js") || url.pathname.endsWith("world-tournament.css") || url.pathname.endsWith("stats-match-history.js") || url.pathname.endsWith("monster-page.css") || url.pathname.endsWith("monster-battle.css") || url.pathname.endsWith("online-room.js") || url.pathname.endsWith("online-room.css")) {
    event.respondWith(networkFirst(request));
    return;
  }
  if (isVersionedAsset(url)) event.respondWith(cacheFirst(request));
});
