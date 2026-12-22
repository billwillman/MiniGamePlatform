import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, mkdir, cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import pg from 'pg'
import { chromium } from '@playwright/test'
import { cluster } from '../deploy/local.mjs'

const root = await mkdtemp(join(tmpdir(), 'flipplay-p9-'))
const app = await cluster({
  root,
  port: 5310,
  pgPort: 55591,
  overrides: { P9_POOL: '8', P9_MAX_ACTIVE: '32', P9_MAIL_PER_MINUTE: '3' },
})
const [player, admin, cdn] = app.origins
const key = (await readFile(join(root, 'operator.key'), 'utf8')).trim()
const auth = { authorization: 'Bearer ' + key }
const account = '/api/v1/player',
  ops = '/api/v1/admin',
  slot = account + '/games/webgl/saves/auto'
let cookie = {}
function call(i, host, path, body, headers = {}) {
  const base = app.nodes[i].base + app.origins.indexOf(host)
  const data = Buffer.isBuffer(body)
    ? body
    : body !== undefined
      ? Buffer.from(JSON.stringify(body))
      : undefined
  return new Promise((resolve, reject) => {
    const cmd = request(
      {
        hostname: '127.0.0.1',
        port: base,
        path,
        method: data ? 'POST' : 'GET',
        headers: {
          host: new URL(host).host,
          origin: host,
          ...(data
            ? {
                'Content-Type': Buffer.isBuffer(body) ? 'application/zip' : 'application/json',
                'Content-Length': data.length,
              }
            : {}),
          ...headers,
        },
      },
      (res) => {
        const parts = []
        res.on('data', (chunk) => parts.push(chunk))
        res.on('error', reject)
        res.on('end', () => {
          const raw = Buffer.concat(parts).toString()
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body:
              res.headers['content-type']?.includes('application/json') && raw ? JSON.parse(raw) : raw,
          })
        })
      },
    )
    cmd.on('error', reject)
    cmd.setTimeout(12000, () => cmd.destroy(Error('Request timeout')))
    cmd.end(data)
  })
}
async function ok(...args) {
  const r = await call(...args)
  assert.equal(r.status, 200, args[2] + ' returned ' + r.status)
  assert.equal(r.headers['x-flipplay-instance'], 'node-' + (args[0] + 1))
  return r.body
}
async function signIn() {
  const challenge = await ok(0, player, account + '/code', { email: 'p9@example.test' })
  assert.equal(challenge.delivery, 'p9-local')
  const code = await readFile(join(root, 'mail', challenge.file), 'utf8')
  const login = { id: challenge.id, code }
  const r = await call(1, player, account + '/login', login)
  assert.equal(r.status, 200)
  cookie = { cookie: r.headers['set-cookie'][0].split(';')[0] }
  assert.equal((await call(0, player, account + '/login', login)).status, 401)
  assert.equal((await ok(0, player, account + '/me', undefined, cookie)).player.id, r.body.player.id)
  assert.equal((await call(0, admin, ops + '/status')).status, 401)
  // Keep the fixed minute mail window deterministic even close to a wall clock boundary.
  if (new Date().getSeconds() !== 59) {
    const before = Math.floor(Date.now() / 60000)
    const codes = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        call(i % 2, player, account + '/code', { email: 'bulk' + i + '@example.test' }),
      ),
    )
    if (
      before === Math.floor(Date.now() / 60000) &&
      before === Math.floor((challenge.expires - 300000) / 60000)
    )
      assert.deepEqual(codes.map((c) => c.status).sort(), [200, 200, 429, 429, 429, 429])
  }
  console.log('PASS cross-instance OTP, cookie, replay, mail limit and protected metrics')
}
async function persistence(snapshot) {
  const { id: run } = await ok(1, player, account + '/games/webgl/runs', { snapshot }, cookie)
  const batch = await Promise.all(
    Array.from({ length: 24 }, (_, i) =>
      call(
        i % 2,
        player,
        slot,
        { run, revision: 0, score: i, data: JSON.stringify({ choice: i }) },
        cookie,
      ),
    ),
  )
  assert.equal(batch.filter((r) => r.status === 200).length, 1)
  assert.equal(batch.filter((r) => r.status === 409).length, 23)
  const save = await ok(0, player, slot, undefined, cookie)
  assert.equal(save.revision, 1)
  assert.deepEqual(save, await ok(1, player, slot, undefined, cookie))
  assert.equal(
    save.score,
    batch.findIndex((r) => r.status === 200),
  )
  console.log('PASS 24 simultaneous CAS writes, 1 saved + 23 conflicts')
  return save
}
async function challenge(snapshot) {
  const page = await ok(0, player, account + '/feed?limit=1', undefined, cookie)
  assert(page.cursor)
  const next = account + '/feed?cursor=' + page.cursor
  assert.equal((await call(1, player, next)).status, 409)
  const rest = await ok(1, player, next, undefined, cookie)
  assert(rest.ids.length > 0 && !rest.ids.includes(page.ids[0]))
  const route = account + '/leaderboards/webgl'
  const board = route + '?snapshot=' + snapshot
  const { attempt } = await ok(0, player, route + '/start', { snapshot }, cookie)
  // Move only this temporary attempt past its 20 s game duration.
  const conn = new pg.Client({ connectionString: app.pg.url })
  await conn.connect()
  try {
    await conn.query("UPDATE challenge_attempts SET started=now()-interval '21 seconds' WHERE id=$1", [
      attempt,
    ])
  } finally {
    await conn.end()
  }
  assert.equal((await ok(1, player, board, undefined, cookie)).best, null)
  await ok(0, player, route + '/finish', { snapshot, attempt, score: 10 }, cookie)
  assert.equal((await ok(1, player, board, undefined, cookie)).best, 10)
  await Promise.all(
    Array.from({ length: 16 }, (_, n) =>
      ok(n % 2, player, route + '/finish', { snapshot, attempt, score: 10 }, cookie),
    ),
  )
  assert.equal((await ok(1, player, account + '/career', undefined, cookie)).totals.rounds, 1)
  console.log(
    'PASS shared feed cursor, account isolation, hot leaderboard and 16 settlement replays counted once',
  )
}
async function publish(first) {
  const path = '/games/canvas-2d/'
  const zip = await readFile('Server/dist/samples/canvas-2d-v2.zip')
  const { snapshot, revision } = await ok(0, admin, ops + '/uploads', zip, auth)
  const preview = await ok(1, admin, ops + path + snapshot + '/preview', {}, auth)
  assert.match(await ok(0, cdn, new URL(preview.url).pathname), /暮色/)
  const decide = (i, action, rev, snap) =>
    ok(
      i,
      admin,
      ops + path + 'decision',
      { action, revision: rev, snapshot: snap, reviewed: true },
      auth,
    )
  await ok(1, cdn, path + first + '/')
  await ok(1, player, '/catalog.json')
  const a = await decide(0, 'publish', revision, snapshot)
  assert.equal((await call(1, cdn, path + first + '/')).status, 404)
  assert.equal(
    (await ok(1, player, '/catalog.json')).games.find((g) => g.manifest.id === 'canvas-2d').snapshot,
    snapshot,
  )
  const warm = await call(1, cdn, path + snapshot + '/')
  assert.equal(warm.status, 200)
  const b = await decide(0, 'rollback', a.revision, first)
  assert.equal(
    (await call(1, cdn, path + snapshot + '/', undefined, { 'If-None-Match': warm.headers.etag }))
      .status,
    404,
  )
  const c = await decide(1, 'unpublish', b.revision, first)
  assert.equal((await call(0, cdn, path + first + '/')).status, 404)
  await decide(1, 'publish', c.revision, first)
  await ok(0, cdn, path + first + '/')
  console.log(
    'PASS cross-instance ZIP, preview, publish, rollback, removal, ETag invalidation and re-release',
  )
}
async function traffic(snapshot) {
  const results = [],
    seen = new Set()
  const started = performance.now()
  await Promise.all(
    Array.from({ length: 32 }, async (_, n) => {
      for (let j = 0; j < 16; j++) {
        const url = (j + n) % 2 ? player + '/catalog.json' : cdn + '/games/webgl/' + snapshot + '/'
        const t = performance.now()
        const r = await fetch(url, { signal: AbortSignal.timeout(8000) })
        await r.arrayBuffer()
        assert.equal(r.status, 200)
        results.push(performance.now() - t)
        seen.add(r.headers.get('x-flipplay-instance'))
      }
    }),
  )
  results.sort((a, b) => a - b)
  assert.equal(seen.size, 2)
  const pct = (q) => results[Math.ceil(results.length * q) - 1].toFixed(1)
  console.log(
    'PASS mixed catalog + live HTML, concurrency 32, requests',
    results.length,
    'p95 ms',
    pct(0.95),
    'p99 ms',
    pct(0.99),
    'elapsed ms',
    Math.round(performance.now() - started),
  )
}
async function overload() {
  const db = new pg.Client({ connectionString: app.pg.url })
  await db.connect()
  try {
    await db.query('BEGIN; LOCK TABLE games IN ACCESS EXCLUSIVE MODE')
    const burst = Promise.all(
      Array.from({ length: 56 }, () => call(0, admin, ops + '/games', undefined, auth)),
    )
    await delay(300)
    await db.query('ROLLBACK')
    const replies = await burst
    assert(
      replies.every((r) => r.status === 200 || (r.status === 503 && r.headers['retry-after'] === '1')),
    )
    const rejected = replies.filter((r) => r.status === 503).length
    assert(rejected > 0)
    const metrics = await ok(0, admin, ops + '/status', undefined, auth)
    assert.equal(metrics.lastAlert.reason, 'overload')
    assert(metrics.peak <= 32 && metrics.pool.used <= 8)
    await ok(0, player, '/readyz')
    console.log('PASS overload alert and recovery, refused', rejected, 'of', replies.length)
  } finally {
    await db.end()
  }
}
async function mobile() {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  const folder = process.argv.includes('--screenshots') ? 'docs/assets/p9' : 'test-results/p9'
  await mkdir(folder, { recursive: true })
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 1,
      locale: 'zh-CN',
    })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.name))
    const fit = async () =>
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await page.goto(player + '/?game=canvas-2d')
    await page.waitForSelector('#stage[data-state=demo]')
    await page.evaluate(() => {
      window.initialFrame = document.querySelector('#stage iframe')
    })
    await context.setOffline(true)
    await page.getByText('网络已断开', { exact: false }).waitFor()
    await fit()
    assert(
      await page.evaluate(
        () =>
          document.querySelector('.network-notice').getBoundingClientRect().top >
          document.querySelector('.stage-top').getBoundingClientRect().bottom,
      ),
    )
    await page.screenshot({ path: join(folder, 'offline.png') })
    await page.setViewportSize({ width: 844, height: 390 })
    await page.route('**/readyz', (r) => r.fulfill({ status: 503 }), { times: 1 })
    await context.setOffline(false)
    await page.getByRole('button', { name: '重新连接' }).tap()
    await page.getByText('连接已恢复').waitFor()
    await fit()
    assert(await page.evaluate(() => !!window.initialFrame && window.initialFrame.isConnected))
    await page.screenshot({ path: join(folder, 'reconnected.png') })
    await page.setViewportSize({ width: 360, height: 780 })
    await page.goto(admin)
    await page.getByText('解锁管理', { exact: true }).first().tap()
    await page.locator('input.key').fill(key)
    await page.getByRole('button', { name: '解锁', exact: true }).tap()
    await page.locator('[data-view=stats]').tap()
    await page.locator('.service-health').waitFor()
    await fit()
    await delay(350)
    await page.screenshot({ path: join(folder, 'operations.png') })
    await page.setViewportSize({ width: 780, height: 360 })
    await page.locator('#refresh-stats').tap()
    await page.locator('.service-health').waitFor()
    await fit()
    assert.deepEqual(errors, [])
    console.log(
      'PASS mobile offline, reconnect, iframe retained and operator dashboard, portrait + landscape',
    )
  } finally {
    await browser.close()
  }
}
async function restore(save, snapshot) {
  const backup = join(root, 'p9.dump')
  app.pg.backup(backup)
  const restored = join(root, 'restore')
  await mkdir(restored, { mode: 0o700 })
  for (const area of ['drafts', 'released'])
    await cp(join(root, area), join(restored, area), { recursive: true })
  const target = app.pg.restore(backup)
  await app.shutdown(app.nodes[0])
  const remaining = await fetch(player + slot, { headers: cookie })
  assert.equal(remaining.headers.get('x-flipplay-instance'), 'node-2')
  assert.deepEqual(await remaining.json(), save)
  await app.shutdown(app.nodes[1])
  await app.start(0, target, restored)
  assert.deepEqual(await ok(0, player, slot, undefined, cookie), save)
  assert((await ok(0, cdn, '/games/webgl/' + snapshot + '/')).length > 0)
  assert((await ok(0, player, '/catalog.json')).games.some((g) => g.snapshot === snapshot))
  console.log(
    'PASS single instance failover and pg_dump -> fresh DB + restored object folder -> login, save, catalog and released file',
  )
}
try {
  app.migrate()
  await signIn()
  const catalog = await ok(0, player, '/catalog.json')
  const snapshot = (id) => catalog.games.find((g) => g.manifest.id === id).snapshot
  const save = await persistence(snapshot('webgl'))
  await challenge(snapshot('webgl'))
  await publish(snapshot('canvas-2d'))
  await traffic(snapshot('webgl'))
  await overload()
  await mobile()
  await restore(save, snapshot('webgl'))
} finally {
  await app.stop()
  // Only this run's mkdtemp tree, never the persistent P9 environment.
  if (root.startsWith(join(tmpdir(), 'flipplay-p9-')))
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
