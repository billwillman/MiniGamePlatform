// Run a real Caddy against private loopback fixtures. No trust store changes.
import { createServer } from 'node:http'
import { request } from 'node:https'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { brotliCompressSync } from 'node:zlib'

const root = await mkdtemp(join(tmpdir(), 'flipplay-proxy-'))
const ip = '127.0.0.1'
const peers = []
const br = brotliCompressSync(Buffer.from('demo wasm chunk'))
const sites = ['PLAYER', 'ADMIN', 'GAME', 'CREATOR']
const exec = process.env.CADDY_BIN || 'caddy'
let child
let ca
let logs = ''
async function listen(handler) {
  const server = createServer(handler)
  server.listen(0, ip)
  await once(server, 'listening')
  peers.push(server)
  return server.address().port
}
try {
  const port = await listen()
  const httpPort = await listen()
  for (const server of peers.splice(0)) await new Promise((r) => server.close(r))
  const env = {
    ...process.env,
    APPDATA: root,
    HOME: root,
    XDG_DATA_HOME: root,
    XDG_CONFIG_HOME: root,
    CADDY_BIND: ip,
    CADDY_HTTP_PORT: String(httpPort),
  }
  for (const site of sites) {
    const host = (env[site + '_HOST'] = site.toLowerCase() + '.localhost:' + port)
    for (const id of ['A', 'B']) {
      const port = await listen((req, res) => {
        if (req.headers.host !== host || req.headers['x-flipplay-route']) return res.writeHead(400).end()
        if (req.url === '/readyz') return res.end('ok')
        res.setHeader('X-Node', site + id)
        if (site === 'GAME') {
          res.writeHead(200, {
            'Content-Type': 'application/wasm',
            'Content-Encoding': 'br',
            'Cache-Control': 'private, no-cache',
            ETag: '"demo"',
          })
          return res.end(br)
        }
        if (req.method === 'POST') {
          let bytes = 0
          req.on('data', (chunk) => {
            bytes += chunk.length
          })
          req.on('end', () => res.end(String(bytes)))
          return
        }
        res.end(req.url)
      })
      env[site + '_' + id] = ip + ':' + port
    }
  }
  env.ROOM_SERVICE = ip + ':' + (await listen((req, res) => res.end('ok')))
  child = spawn(exec, ['run', '--config', resolve('Server/deploy/Caddyfile')], {
    env,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  child.stderr.on('data', (d) => {
    logs = (logs + d).slice(-2000)
  })
  child.on('error', (e) => {
    logs = e.message
  })
  function send(site, body) {
    return new Promise((yes, no) => {
      const host = env[site + '_HOST']
      const req = request(
        {
          hostname: ip,
          servername: host.split(':')[0],
          port,
          ca,
          agent: false,
          method: body ? 'POST' : 'GET',
          path: '/probe?x=1',
          headers: {
            Host: host,
            'X-FlipPlay-Route': 'canary',
            'Accept-Encoding': 'br',
            ...(body ? { 'Content-Length': body.length } : {}),
          },
          signal: AbortSignal.timeout(15000),
        },
        (res) => {
          const chunks = []
          res.on('data', (chunk) => chunks.push(chunk))
          res.on('end', () =>
            yes({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }),
          )
        },
      )
      req.on('error', no)
      req.end(body)
    })
  }
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error(logs)
    const file = (await readdir(root, { recursive: true })).find((f) => f.endsWith('root.crt'))
    if (file) {
      ca = await readFile(join(root, file))
      if ((await send('PLAYER').catch(() => null))?.status === 200) break
    }
    await wait(100)
  }
  assert.ok(ca, logs)
  for (const site of sites) {
    const nodes = []
    for (let i = 0; i < 2; i++) {
      const { headers, bytes, status } = await send(site)
      assert.equal(status, 200)
      nodes.push(headers['x-node'])
      if (site === 'GAME') {
        assert.equal(headers['content-type'], 'application/wasm')
        assert.equal(headers['content-encoding'], 'br')
        assert.equal(headers.etag, '"demo"')
        assert.equal(headers['cache-control'], 'private, no-cache')
        assert.deepEqual(bytes, br)
      } else assert.equal(bytes.toString(), '/probe?x=1')
    }
    assert.deepEqual(nodes.sort(), [site + 'A', site + 'B'])
  }
  const cap = 64 * 1024 * 1024
  assert.equal((await send('CREATOR', Buffer.alloc(cap))).bytes.toString(), String(cap))
  assert.equal((await send('CREATOR', Buffer.alloc(cap + 1))).status, 413)
  console.log('PASS Caddy HTTPS, four hosts, both origins, query, Brotli WASM, ETag, 64 MiB and +1 byte')
} finally {
  if (child?.pid && child.exitCode === null) {
    const done = once(child, 'exit')
    child.kill()
    await done
  }
  for (const server of peers) {
    server.closeAllConnections()
    server.close()
  }
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
