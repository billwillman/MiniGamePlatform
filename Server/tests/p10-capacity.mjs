import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { request } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import { assignment, percentage } from '../deploy/rollout.mjs'

const api = '/api/v1/player',
  slot = api + '/games/webgl/saves/auto',
  me = api + '/me'
const node = (r) => r.headers.get('x-flipplay-instance')
const round = (n) => Math.round(n * 10) / 10

class Histogram {
  bins = new Uint32Array(10002)
  count = 0
  errors = 0
  bytes = 0
  status = {}
  add(ms, code, bytes, ok) {
    this.count++
    this.bins[Math.min(10001, Math.ceil(ms))]++
    this.bytes += bytes
    this.status[code] = (this.status[code] ?? 0) + 1
    if (!ok) this.errors++
  }
  q(p) {
    let rank = Math.ceil(this.count * p)
    for (let i = 0; i < this.bins.length; i++) if ((rank -= this.bins[i]) <= 0) return i
  }
  summary() {
    return {
      requests: this.count,
      errors: this.errors,
      responseBytes: this.bytes,
      status: this.status,
      p50: this.q(0.5),
      p95: this.q(0.95),
      p99: this.q(0.99),
    }
  }
}

async function call(url, cookie, body) {
  const r = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  assert.equal(r.status, 200, new URL(url).pathname + ' status ' + r.status)
  return { data: await r.json(), instance: node(r), cookie: r.headers.get('set-cookie') }
}

async function login(root, player, snapshot, index) {
  const { data: c } = await call(player + api + '/code', null, {
    email: 'p10-' + index + '@example.test',
  })
  const code = await readFile(join(root, 'mail', c.file), 'utf8')
  const result = await call(player + api + '/login', null, { id: c.id, code })
  const cookie = result.cookie.split(';')[0]
  const run = await call(player + api + '/games/webgl/runs', cookie, { snapshot })
  return { id: result.data.player.id, index, cookie, run: run.data.id, revision: 0 }
}

async function splitTest(player, rollout, user, snapshot) {
  const distribution = []
  for (const bad of [11, -1, NaN, '2.1']) assert.equal(percentage(bad), 0)
  assert(!assignment('POST', slot, 'fp-bucket=0', 10, false).candidate)
  assert(!assignment('GET', '/api/v1/admin/status', 'fp-bucket=0', 10, false).candidate)
  for (const percent of [0, 1, 5, 10, 0]) {
    rollout.percent = percent
    let hits = 0
    for (let b = 0; b < 100; b++) {
      const r = await call(player + me, user.cookie + '; fp-bucket=' + b)
      assert.equal(r.data.player.id, user.id)
      const candidate = r.instance === 'node-3'
      assert.equal(candidate, b < percent)
      if (candidate) hits++
    }
    distribution.push(hits)
  }
  rollout.percent = 5
  const write = await call(player + api + '/games/webgl/runs', user.cookie + '; fp-bucket=0', {
    snapshot,
  })
  assert.notEqual(write.instance, 'node-3')
  assert.match((await call(player + me, user.cookie)).cookie || '', /fp-bucket=\d+;/)
  console.log('PASS deterministic routing per 100 buckets', distribution)
  return distribution
}

function status(worker, admin, key) {
  return new Promise((done, fail) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: worker.base + 1,
        path: '/api/v1/admin/status',
        headers: { host: new URL(admin).host, authorization: 'Bearer ' + key },
      },
      (r) => {
        const chunks = []
        r.on('data', (x) => chunks.push(x))
        r.on('end', () => {
          if (r.statusCode !== 200) {
            done(null)
            return
          }
          try {
            done(JSON.parse(Buffer.concat(chunks)))
          } catch (error) {
            fail(error)
          }
        })
        r.on('error', fail)
      },
    )
    req.setTimeout(3000, () => req.destroy())
    req.on('error', fail)
    req.end()
  })
}

async function phase(app, db, key, users, snapshot, { name, seconds, parallel, pauseMs }) {
  const [player, admin, cdn] = app.origins
  const endpoints = {
    catalog: player + '/catalog.json',
    game: cdn + '/games/webgl/' + snapshot + '/',
    me: player + me,
    save: player + slot,
    saveRead: player + slot,
    history: player + api + '/recent',
    career: player + api + '/career',
    leaderboard: player + api + '/leaderboards/webgl?snapshot=' + snapshot,
  }
  const samples = {},
    hits = {},
    total = new Histogram()
  const pool = { maxWaiting: 0, maxUsed: 0, lockSamples: 0, peakLockWaiters: 0, missed: 0 }
  let collecting = false,
    lastPoll
  const poll = async () => {
    collecting = true
    try {
      const result = await db.query(
        "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
      )
      pool.lockSamples++
      pool.peakLockWaiters = Math.max(pool.peakLockWaiters, result.rows[0].waiting)
      for (const worker of app.nodes) {
        const s = await status(worker, admin, key)
        if (!s) {
          pool.missed++
          continue
        }
        pool.maxWaiting = Math.max(pool.maxWaiting, s.pool.waiting)
        pool.maxUsed = Math.max(pool.maxUsed, s.pool.used)
      }
    } catch {
      pool.missed++
    } finally {
      collecting = false
    }
  }
  const start = performance.now(),
    deadline = start + seconds * 1000
  const timer = setInterval(() => {
    if (!collecting) lastPoll = poll()
  }, 1000)
  async function worker(n) {
    const user = users[n % users.length]
    const writer = n < Math.min(users.length, Math.floor(parallel / 4))
    let step = n
    while (performance.now() < deadline) {
      const op = writer
        ? 'save'
        : ['catalog', 'game', 'me', 'history', 'leaderboard', 'saveRead', 'career', 'game'][step % 8]
      const cookie = user.cookie + '; fp-bucket=' + ((n * 23 + Math.floor(step / 8)) % 100)
      const begin = performance.now()
      let ok = false,
        code = 'network',
        bytes = 0
      try {
        const body = writer
          ? {
              run: user.run,
              revision: user.revision,
              score: user.revision + 1,
              data: JSON.stringify({ actor: user.index, seq: user.revision + 1 }),
            }
          : undefined
        const r = await fetch(endpoints[op], {
          method: writer ? 'POST' : 'GET',
          headers:
            op === 'game' || op === 'catalog'
              ? {}
              : { cookie, ...(writer ? { 'content-type': 'application/json' } : {}) },
          body: writer ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(8000),
          redirect: 'error',
        })
        code = r.status
        const raw = Buffer.from(await r.arrayBuffer())
        bytes = raw.length
        const instance = node(r)
        hits[instance] = (hits[instance] || 0) + 1
        if (code === 200 && bytes > 0) {
          const data = op === 'game' ? null : JSON.parse(raw)
          if (writer) {
            ok = data.revision === user.revision + 1 && data.data === body.data && instance !== 'node-3'
            if (ok) user.revision++
          } else if (op === 'me') ok = data.player.id === user.id
          else if (op === 'saveRead')
            ok = data.revision === 0 || JSON.parse(data.data).actor === user.index
          else if (op === 'catalog') ok = data.games.some((g) => g.snapshot === snapshot)
          else if (op === 'game') ok = r.headers.get('content-type')?.startsWith('text/html') === true
          else ok = typeof data === 'object' && data !== null
        }
      } catch {
        ok = false
      }
      const ms = performance.now() - begin
      total.add(ms, code, bytes, ok)
      ;(samples[op] ??= new Histogram()).add(ms, code, bytes, ok)
      if (writer && !ok) break
      step++
      if (pauseMs) await sleep(pauseMs)
    }
  }
  try {
    await Promise.all(Array.from({ length: parallel }, (_, n) => worker(n)))
  } finally {
    clearInterval(timer)
  }
  const elapsed = performance.now() - start
  await lastPoll
  const result = {
    name,
    parallel,
    pauseMs,
    seconds: round(elapsed / 1000),
    rps: round((total.count * 1000) / elapsed),
    ...total.summary(),
    pool,
    hits,
    endpoints: Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, v.summary()])),
  }
  console.log(
    name,
    'clients',
    parallel,
    'req',
    total.count,
    'errors',
    total.errors,
    'p95/p99',
    result.p95,
    result.p99,
    'rps',
    result.rps,
  )
  return result
}

export async function capacity(app, root, rollout, plan) {
  const [player] = app.origins
  const key = (await readFile(join(root, 'operator.key'), 'utf8')).trim()
  const catalog = await call(player + '/catalog.json')
  const snapshot = catalog.data.games.find((g) => g.manifest.id === 'webgl').snapshot
  const actors = []
  for (let i = 0; i < 8; i++) actors.push(await login(root, player, snapshot, i))
  const distribution = await splitTest(player, rollout, actors[0], snapshot)
  const db = new pg.Client({ connectionString: app.pg.url })
  await db.connect()
  try {
    const phases = []
    for (const spec of plan) phases.push(await phase(app, db, key, actors, snapshot, spec))
    const actor = actors[0]
    const trial = actor.cookie + '; fp-bucket=0'
    assert.equal((await call(player + me, trial)).instance, 'node-3')
    await app.shutdown(app.nodes[2])
    const fallback = await call(player + me, trial)
    assert.notEqual(fallback.instance, 'node-3')
    assert.equal(rollout.percent, 0)
    assert.equal(fallback.data.player.id, actor.id)
    await app.shutdown(app.nodes[0])
    const remaining = await call(player + slot, trial)
    assert.equal(remaining.instance, 'node-2')
    assert.equal(remaining.data.revision, actor.revision)
    await app.start(0)
    await app.start(2)
    assert.notEqual((await call(player + me, trial)).instance, 'node-3')
    for (const user of actors) {
      const { data } = await call(player + slot, user.cookie)
      assert(user.revision > 0)
      assert.equal(data.revision, user.revision)
      assert.equal(data.score, user.revision)
      assert.deepEqual(JSON.parse(data.data), { actor: user.index, seq: user.revision })
    }
    const writes = actors.reduce((sum, a) => sum + a.revision, 0)
    assert.equal(
      phases.reduce((sum, p) => sum + p.endpoints.save.requests - p.endpoints.save.errors, 0),
      writes,
    )
    console.log('PASS rollback, stable failover, cold restart, verified saves', writes)
    return {
      snapshot,
      distribution,
      phases,
      users: actors.length,
      writes,
      reconciled: true,
      failover: true,
      rollback: true,
    }
  } finally {
    await db.end()
  }
}
