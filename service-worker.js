// Advance the release and HTML asset versions together whenever the shell changes.
const RELEASE = 'v5'
const scope = self.registration.scope
const prefix = 'caddie-shell:' + scope + ':'
const current = prefix + RELEASE
const url = path => new URL(path, scope).href
const pages = new Map([
  [url('./'), url('./index.html')],
  [url('./index.html'), url('./index.html')],
  [url('./legacy-scorecard.html'), url('./legacy-scorecard.html')]
])
const assets = new Set([
  'register-service-worker.js', 'quick-read-math.js', 'field-capture.js', 'field-log.js',
  'styles.css', 'app.js'
].map(path => url(path + '?v=5')).concat([
  'manifest.json', 'caddie-icon-v3-192.png', 'caddie-icon-v3-512.png',
  'caddie-icon-v3-180.png', 'caddie-icon-v3-48.png'
].map(url)))

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const shell = await caches.open(current)
    const requests = [...new Set(pages.values()), ...assets].map(path => new Request(path, {cache:'reload'}))
    const responses = await Promise.all(requests.map(request => fetch(request)))
    if (responses.some(response => !response.ok || response.redirected)) throw new Error('Incomplete offline shell')
    // A login page returned as a 200 must not become the offline app.
    const index = await responses[0].clone().text()
    if (!index.includes('data-caddie-release="' + RELEASE + '"')) throw new Error('App shell version mismatch')
    await Promise.all(requests.map((request, i) => shell.put(request, responses[i])))
    await shell.put(url('./__caddie_offline_ready__'), new Response(RELEASE))
  })())
})

self.addEventListener('activate', event => {
  // Leaving the immediately preceding shell available lets open, older pages
  // finish loading their versioned assets while their tabs wait for a reload.
  event.waitUntil((async () => {
    const older = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== current)
    await Promise.all(older.slice(0, -1).map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('message', event => {
  if (event.data === 'caddie-activate') self.skipWaiting()
  if (event.data === 'caddie-offline-ready' && event.ports[0]) {
    event.waitUntil(caches.open(current).then(async shell => {
      const ready = await shell.match(url('./__caddie_offline_ready__'))
      event.ports[0].postMessage({ready: Boolean(ready), release: RELEASE})
    }))
  }
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  const lookup = new URL(req.url)
  lookup.search = ''
  const page = req.mode === 'navigate' && pages.get(lookup.href)
  if (page) {
    event.respondWith(caches.open(current).then(async shell => {
      // Serving the installed HTML and assets as one release keeps updates coherent.
      return await shell.match(page) || fetch(req)
    }))
  } else if (assets.has(req.url)) {
    event.respondWith(caches.open(current).then(async shell => await shell.match(req) || fetch(req)))
  } else if (req.url.startsWith(scope) && /\?v=\d+$/.test(req.url)) {
    event.respondWith((async () => {
      const older = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== current).reverse()
      for (const key of older) {
        const cached = await (await caches.open(key)).match(req)
        if (cached) return cached
      }
      return fetch(req)
    })())
  }
})
