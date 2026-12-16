// SPDX-License-Identifier: GPL-3.0-or-later
const CACHE = "integral-pwa-shell-5b056154cb58fa0b";
// Development and normal releases share an origin, never their cache namespace.
const CACHE_PREFIX = new URL(self.registration.scope).pathname === '/integral-emulator_pwa_dev/' ? 'integral-pwa-dev:' : '';
const ACTIVE_CACHE = CACHE_PREFIX + CACHE;
const OPTIONAL_ASSETS = ["runtime/n64/memory-B/mupen64plus_next_libretro.js", "runtime/n64/memory-B/mupen64plus_next_libretro.wasm", "runtime/n64/memory-B/provenance.json", "runtime/n64/memory-C/mupen64plus_next_libretro.js", "runtime/n64/memory-C/mupen64plus_next_libretro.wasm", "runtime/n64/memory-C/provenance.json", "runtime/n64/memory-D/mupen64plus_next_libretro.js", "runtime/n64/memory-D/mupen64plus_next_libretro.wasm", "runtime/n64/memory-D/provenance.json", "runtime/n64/memory-E/mupen64plus_next_libretro.js", "runtime/n64/memory-E/mupen64plus_next_libretro.wasm", "runtime/n64/memory-E/provenance.json", "runtime/n64/memory-F/mupen64plus_next_libretro.js", "runtime/n64/memory-F/mupen64plus_next_libretro.wasm", "runtime/n64/memory-F/provenance.json", "runtime/n64/asyncify-as32/mupen64plus_next_libretro.js", "runtime/n64/asyncify-as32/mupen64plus_next_libretro.wasm", "runtime/n64/asyncify-as32/provenance.json", "runtime/n64/asyncify-as128/mupen64plus_next_libretro.js", "runtime/n64/asyncify-as128/mupen64plus_next_libretro.wasm", "runtime/n64/asyncify-as128/provenance.json", "runtime/n64/asyncify-as512/mupen64plus_next_libretro.js", "runtime/n64/asyncify-as512/mupen64plus_next_libretro.wasm", "runtime/n64/asyncify-as512/provenance.json"];
const ASSETS = ["n64-cpu.js", "n64-memory.js", "clock.js", "mobile-session.js", "mobile-emulator.js", "runtime/mobile.js", "runtime/mobile.wasm", "libmobile-LICENSE.txt", "./", "index.html", "style.css", "app.js", "emulator.js", "room-ui.js", "room-remote.js", "room-media.js", "room-protocol.js", "storage.js", "server.js", "controller.js", "layout.js", "screen.js", "manifest.json", "icon.svg", "icon-192.png", "icon-512.png", "runtime/gb.js", "runtime/gb.wasm", "runtime/audio-worklet.js", "LICENSE.txt", "SameBoy-LICENSE.txt", "room-host.js", "room-host-media.js", "host-runtime.js", "host-worker.js", "host-core.js", "host-core-input.js", "runtime/room-host.js", "runtime/room-host.wasm", "room-finalize.js", "n64-emulator.js", "n64-controller.js", "n64-runtime.js", "n64-save.js", "n64-frame.html", "runtime/n64/mupen64plus_next_libretro.js", "runtime/n64/mupen64plus_next_libretro.wasm", "runtime/n64/provenance.json", "N64-LICENSE.txt", "n64-log-store.js", "n64-log-data.js", "n64-log-worker.js", "n64-diagnostics.js", "n64-log-ui.js", "n64-video-probe.js", "n64-cpu-probe.js", "n64-repro.js", "n64-checkpoint-store.js", "n64-checkpoint-worker.js", "n64-checkpoints.js", "n64-recovery.js", "n64-layout.js", "n64-exit-return.js"];
self.addEventListener("install", event => {
  // Atomic shell installation. API responses, ROM and SAV never enter this cache.
  event.waitUntil(caches.open(ACTIVE_CACHE).then(cache => cache.addAll(ASSETS.map(asset => new Request(new URL(asset,self.registration.scope),{cache:"reload"})))));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX + "integral-pwa-shell-") && key !== ACTIVE_CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || url.search || ![...ASSETS,...OPTIONAL_ASSETS].some(asset => new URL(asset, scope).pathname === url.pathname)) return;
  event.respondWith(caches.open(ACTIVE_CACHE).then(async cache => {
    const cached = await cache.match(event.request);
    if(cached)return cached;
    const response=await fetch(event.request);if(response.ok){try{await cache.put(event.request,response.clone());}catch{ /* Keep online play available when storage is full. */ }}return response;
  }));
});

self.addEventListener("message", event => {
  if (event.data?.type !== "APPLY_UPDATE" || !event.ports[0]) return;
  const reply = event.ports[0];
  event.waitUntil((async () => {
    const source = event.source;
    if (!source?.id || !source.url.startsWith(self.registration.scope)) {
      reply.postMessage({ok:false,message:"アプリの画面から更新してください。"});return;
    }
    const windows = await self.clients.matchAll({type:"window",includeUncontrolled:true});
    if (windows.some(client => client.id !== source.id && client.url.startsWith(self.registration.scope))) {
      reply.postMessage({ok:false,message:"ほかのタブやPWAで開いているこのアプリを閉じてから、もう一度お試しください。"});return;
    }
    reply.postMessage({ok:true});
    await self.skipWaiting();
  })().catch(() => reply.postMessage({ok:false,message:"更新を適用できませんでした。もう一度お試しください。"})));
});
