// The build injects the exact offline shell paths and version above.
const prefix = 'flipplay-shell-'
const shell = prefix + version
self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(shell)
      await cache.addAll(paths.map((p) => new Request(p, { cache: 'reload', credentials: 'omit' })))
      await self.skipWaiting()
    })(),
  ),
)
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith(prefix) && name !== shell) await caches.delete(name)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (event) => {
  const req = event.request,
    url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin) return
  const entry = url.pathname
  if (req.mode === 'navigate' && (entry === '/' || entry === '/index.html')) {
    event.respondWith(
      fetch(req, { signal: AbortSignal.timeout(8000) }).catch(async () =>
        (await caches.open(shell)).match('/playback.html'),
      ),
    )
  } else if (paths.includes(entry)) {
    event.respondWith(caches.open(shell).then(async (cache) => (await cache.match(entry)) ?? fetch(req)))
  }
})
