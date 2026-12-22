// In-process contract checks only. No outgoing object storage, edge or mail requests.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { distribute } from '../deploy/edge.mjs'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
  ssr: { noExternal: ['@mini/contracts'] },
})
const network = globalThis.fetch
try {
  const { R2Store } = await vite.ssrLoadModule('/Server/src/infrastructure/r2-store.ts')
  const { StagingMail } = await vite.ssrLoadModule('/Server/src/infrastructure/staging-mail.ts')
  const files = new Map()
  globalThis.fetch = async (request) => {
    const url = new URL(request.url)
    assert.equal(url.hostname, '0'.repeat(32) + '.r2.cloudflarestorage.com')
    assert(request.headers.get('authorization')?.startsWith('AWS4-HMAC-SHA256 '))
    if (request.method === 'PUT') {
      files.set(url.pathname, Buffer.from(await request.arrayBuffer()))
      return new Response(null, { status: 200 })
    }
    const bytes = files.get(url.pathname)
    return bytes
      ? new Response(bytes, { headers: { 'content-length': String(bytes.length) } })
      : new Response(null, { status: 404 })
  }
  const store = new R2Store('0'.repeat(32), 'test-bucket', 'example', 'local-mock')
  const meta = await store.stage(await readFile('Server/dist/samples/canvas-2d.zip'))
  const hash = meta.files['index.html'].hash
  assert(files.has('/test-bucket/uploads/' + meta.snapshot + '.zip'))
  await assert.rejects(store.read(hash, true))
  await store.promote(meta.files)
  assert.deepEqual(await store.read(hash, false), await store.read(hash, true))
  files.set('/test-bucket/released/' + hash, Buffer.from('unexpected'))
  await assert.rejects(store.read(hash, true), /digest mismatch/)
  let sends = 0
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails')
    assert.deepEqual(JSON.parse(options.body).to, ['test@example.test'])
    assert.equal(options.headers['Idempotency-Key'], 'login/check')
    return new Response(null, { status: ++sends === 1 ? 200 : 503 })
  }
  const mail = new StagingMail(
    { query: async () => ({ rowCount: 1 }) },
    { from: 'sender@example.test', key: 'local-mock' },
    10,
  )
  await mail.deliver('check', '000000', 'test@example.test')
  await assert.rejects(mail.deliver('check', '000000', 'test@example.test'), (e) => e.status === 503)
  console.log(
    'PASS simulated R2 signed requests, private promotion, corrupt response and email success/failure',
  )
} finally {
  globalThis.fetch = network
  await vite.close()
}
const data = new Map(),
  pending = []
const cache = {
  match: async (key) => data.get(key.url)?.clone(),
  put: async (key, response) => data.set(key.url, response),
}
const url = 'https://games.staging.example/games/webgl/' + '0'.repeat(64) + '/index.html'
const etag = '"' + 'a'.repeat(64) + '"'
const dispatch = (req, upstream) => distribute(req, cache, upstream, (t) => pending.push(t))
await dispatch(
  new Request(url),
  async () => new Response('live', { headers: { ETag: etag, 'Cache-Control': 'private, no-cache' } }),
)
await Promise.all(pending)
assert.equal(data.size, 1)
const validate = async (req) => {
  assert.equal(req.headers.get('If-None-Match'), etag)
  return new Response(null, { status: 304, headers: { ETag: etag } })
}
const hit = await dispatch(new Request(url), validate)
assert.equal(await hit.text(), 'live')
assert.match(hit.headers.get('Cache-Control'), /must-revalidate/)
assert.equal(
  (await dispatch(new Request(url, { headers: { 'If-None-Match': etag } }), validate)).status,
  304,
)
for (const status of [404, 503]) {
  assert.equal(
    (await dispatch(new Request(url), async () => new Response(null, { status }))).status,
    status,
  )
}
for (const path of ['/preview/example/', '/catalog.json', '/api/v1/player/me']) {
  await dispatch(new Request(new URL(path, url)), async () => new Response('private'))
}
assert.equal(data.size, 1)
console.log('PASS simulated edge revalidation, removal, unavailable origin and preview/API bypass')
