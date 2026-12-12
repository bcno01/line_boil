// アプリ本体を端末に保存して、オフラインでも使えるようにする。
// ファイルを変更・追加したら CACHE_VERSION と SHELL_FILES を更新すること。
const CACHE_VERSION = "v2";
const CACHE_NAME = `yuresen-${CACHE_VERSION}`;

const SHELL_FILES = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/style.css",
  "./src/main.js",
  "./src/worker.js",
  "./src/engine.js",
  "./src/samples.js",
  "./src/video.js",
  "./src/encode/crc32.js",
  "./src/encode/gif.js",
  "./src/encode/png.js",
  "./src/encode/zip.js",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        // 同じドメインの別アプリのキャッシュは消さない
        Promise.all(keys.filter((k) => k.startsWith("yuresen-") && k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => (await cache.match(request)) ?? fetch(request))
  );
});
