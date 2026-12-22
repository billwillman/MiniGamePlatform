import { strict as assert } from 'node:assert'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm, readFile, stat, cp, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { unzipSync, zipSync } from 'fflate'
import pg from 'pg'
import { cluster } from '../deploy/local.mjs'
import { startTrials } from '../deploy/trials.mjs'

const parallel = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)))
const ms = (start) => Math.round(performance.now() - start)
function stats(samples) {
  const times = samples.toSorted((a, b) => a - b)
  const at = (p) => times[Math.ceil(times.length * p) - 1]
  return { requests: times.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }
}

// Each run owns the disposable cluster. Do not point the drill at a service URL.
export async function isolated(port, fn) {
  const prefix = join(tmpdir(), 'flipplay-p28-')
  const root = await mkdtemp(prefix)
  let app
  try {
    app = await cluster({
      port,
      pgPort: port + 10000,
      root,
      p27: true,
      trials: false,
      overrides: { P9_POOL: '8', P9_MAX_ACTIVE: '128' },
    })
    return await fn(app, root)
  } finally {
    await app?.stop()
    if (root.startsWith(prefix))
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  }
}

async function request(site, path, auth = {}, body, status = 200) {
  const start = performance.now(),
    zip = Buffer.isBuffer(body)
  const r = await fetch(site + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: {
      origin: site,
      ...auth,
      ...(body ? { 'content-type': zip ? 'application/zip' : 'application/json' } : {}),
    },
    body: zip ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  })
  const data = await r.json()
  if (status) assert.equal(r.status, status, path + ' ' + r.status)
  return {
    data,
    status: r.status,
    ms: ms(start),
    instance: r.headers.get('x-flipplay-instance'),
    cookie: r.headers.get('set-cookie')?.split(';')[0],
  }
}
const api = '/api/v1/player'
async function login(root, origin, who) {
  const { data: c } = await request(origin, api + '/code', {}, { email: who + '@example.test' })
  const { data, cookie } = await request(
    origin,
    api + '/login',
    {},
    { id: c.id, code: await readFile(join(root, 'mail', c.file), 'utf8') },
  )
  return { cookie, 'x-player': data.player.id }
}
async function connect(connectionString) {
  const db = new pg.Client({ connectionString, statement_timeout: 8000, connectionTimeoutMillis: 5000 })
  await db.connect()
  return db
}

async function queue(app, root, db, count) {
  const [player, admin, , studio] = app.origins
  const applicant = await login(root, player, 'artist')
  const staff = {
    authorization: 'Bearer ' + (await readFile(join(root, 'operator.key'), 'utf8')).trim(),
  }
  const path = '/api/v1/admin/operations/creators'
  await request(player, api + '/creator/apply', applicant, { reason: '本地恢复验收样例' })
  const {
    data: { items },
  } = await request(admin, path, staff)
  const row = items.find((p) => p.id === applicant['x-player'])
  await request(admin, path + '/' + row.id, staff, { revision: row.revision, status: 'active' })
  const author = await login(root, studio, 'artist')
  const files = unzipSync(await readFile('Server/dist-p27/samples/skyline.zip'))
  const original = JSON.parse(Buffer.from(files['game.json']))
  for (let n = 0; n < count; n++) {
    const manifest = { ...original, id: 'drill-' + n, title: '试跑 ' + n }
    const archive = Buffer.from(
      zipSync({ ...files, 'game.json': Buffer.from(JSON.stringify(manifest)) }),
    )
    await request(studio, '/api/v1/creator/uploads', author, archive)
  }
  const {
    rows: [{ n }],
  } = await db.query("SELECT count(*)::int AS n FROM studio_trials WHERE state='queued'")
  assert.equal(n, count)
  return n
}

async function race(n, fn) {
  const answers = await parallel(n, fn)
  assert.equal(answers.filter((x) => x.status === 200).length, 1)
  assert.equal(answers.filter((x) => x.status === 409).length, n - 1)
  return answers.find((x) => x.status === 200).data
}

async function ledger(db) {
  const tables = [
    'players',
    'games',
    'versions',
    'saves',
    'live_rooms',
    'room_results',
    'studio_runs',
    'studio_trials',
    'studio_reports',
  ]
  const sums = {}
  for (const table of tables) {
    const { rows } = await db.query('SELECT to_jsonb(t)::text AS row FROM ' + table + ' t ORDER BY 1')
    const hash = createHash('sha256')
    for (const item of rows) hash.update(item.row + '\n')
    sums[table] = { count: rows.length, digest: hash.digest('hex') }
  }
  return sums
}
async function verifyObjects(root, db) {
  const { rows } = await db.query('SELECT files,approved FROM versions')
  const expected = { drafts: new Set(), released: new Set() }
  for (const item of rows)
    for (const file of Object.values(item.files)) {
      expected.drafts.add(file.hash)
      if (item.approved) expected.released.add(file.hash)
    }
  let bytes = 0,
    objects = 0
  for (const [area, required] of Object.entries(expected)) {
    const dir = join(root, area)
    const names = await readdir(dir)
    for (const name of names) {
      assert.match(name, /^[a-f0-9]{64}$/)
      const content = await readFile(join(dir, name))
      assert.equal(createHash('sha256').update(content).digest('hex'), name)
      required.delete(name)
      objects++
      bytes += content.length
    }
    assert.equal(required.size, 0, 'missing ' + area + ' blobs')
  }
  return { objects, bytes }
}

export async function drill(plan) {
  return isolated(5910, async (app, root) => {
    const [player, , cdn, creator] = app.origins
    const get = async (...args) => (await request(player, ...args)).data
    const slot = api + '/games/webgl/saves/auto'
    const snapshot = (await get('/catalog.json')).games.find((g) => g.manifest.id === 'webgl').snapshot
    const publicAsset = '/games/webgl/' + snapshot + '/'
    const asset = async () => {
      const r = await fetch(cdn + publicAsset, { signal: AbortSignal.timeout(6000) })
      assert.equal(r.status, 200)
      return createHash('sha256')
        .update(Buffer.from(await r.arrayBuffer()))
        .digest('hex')
    }
    const entry = await asset()
    const [a, b, observer] = await Promise.all(
      ['host', 'guest', 'watch'].map((name) => login(root, player, name)),
    )
    const run = (await get(api + '/games/webgl/runs', a, { snapshot })).id
    const rooms = api + '/rooms'
    const game = 'orbit-four-v1'
    const room = await get(rooms, a, { mode: 'friend', game, nonce: randomUUID() })
    const current = rooms + '/' + room.code
    await get(rooms, b, { mode: 'join', game, code: room.code, nonce: randomUUID() })
    const move = (revision, column) => ({ kind: 'drop', revision, column })
    await get(current, a, move(2, 3))
    let db = await connect(app.pg.url),
      stopWorker
    try {
      const backlog = await queue(app, root, db, plan.backlog)
      const queueStart = performance.now()
      stopWorker = await startTrials(app.pg.url, app.origins)
      const timings = [],
        writes = [],
        instances = new Set()
      let revision = 0,
        overlapped = 0
      const ready = async () =>
        (await db.query("SELECT count(*)::int AS n FROM studio_trials WHERE state='pass'")).rows[0].n
      // Each wave races a single save key. Only one CAS may succeed per revision.
      for (let i = 0; i < plan.rounds; i++) {
        const before = revision
        if ((await ready()) < backlog) overlapped++
        const [saved] = await Promise.all([
          race(plan.contenders, async (k) => {
            const response = await request(
              player,
              slot,
              a,
              { run, revision: before, score: i + 1, data: JSON.stringify({ seq: i + 1, writer: k }) },
              0,
            )
            writes.push(response.ms)
            instances.add(response.instance)
            return response
          }),
          parallel(plan.hotLanes - plan.contenders, async (k) => {
            const spectator = k % 2 === 0
            const response = await request(player, spectator ? current : slot, spectator ? observer : a)
            if (spectator) {
              assert.equal(response.data.you, 0)
              assert.equal(response.data.revision, 3)
            } else assert([before, before + 1].includes(response.data.revision))
            timings.push(response.ms)
            instances.add(response.instance)
          }),
        ])
        revision = saved.revision
        assert.equal(revision, i + 1)
        assert.deepEqual(await get(slot, a), saved)
        await sleep(35)
      }
      assert.deepEqual([...instances].sort(), ['node-1', 'node-2'])
      const hotspot = {
        backlog,
        overlapped,
        lanes: plan.hotLanes,
        committed: revision,
        conflicts: writes.length - revision,
        reads: stats(timings),
        writes: stats(writes),
        unexpected: 0,
        nodes: instances.size,
      }
      console.log('P28 hot key', hotspot)
      while ((await ready()) < backlog) {
        assert(ms(queueStart) < 90000, 'Trial queue did not drain')
        await sleep(250)
      }
      await stopWorker()
      stopWorker = undefined
      hotspot.queueMs = ms(queueStart)
      hotspot.passed = await ready()
      const save = await get(slot, a)
      assert.equal(save.revision, plan.rounds)
      assert.equal(JSON.parse(save.data).seq, plan.rounds)
      const timeline = []
      const t0 = performance.now()
      const note = (event) => timeline.push({ event, ms: ms(t0) })
      note('drain')
      await app.shutdown(app.nodes[0])
      const serving = await request(player, '/readyz')
      assert.equal(serving.instance, 'node-2')
      assert.equal(serving.data.ready, true)
      note('single-node')
      const reconnect = await parallel(plan.fanout, () => request(player, current, observer))
      assert.ok(
        reconnect.every((r) => r.data.revision === 3 && r.instance === 'node-2' && r.data.you === 0),
      )
      assert.deepEqual(await get(slot, a), save)
      await get(current, b, move(3, 6))
      await app.start(0)
      note('restart')
      const cold = await parallel(plan.fanout, () => request(player, '/catalog.json'))
      assert.equal(new Set(cold.map((r) => r.instance)).size, 2)
      assert.ok(cold.every((r) => r.data.games.some((g) => g.snapshot === snapshot)))
      assert.equal(await asset(), entry)
      for (const [i, column] of [2, 6, 1, 6].entries())
        await get(current, i % 2 ? b : a, move(4 + i, column))
      await race(plan.contenders, () => request(player, current, a, move(8, 0), 0))
      assert.equal((await get(current, observer)).winner, 1)
      note('settled')
      const failover = {
        reconnect: stats(reconnect.map((r) => r.ms)),
        cold: stats(cold.map((r) => r.ms)),
        survivorMs: timeline[1].ms,
        timeline,
      }
      // Freeze this test cluster before copying both sides of the recovery point.
      const challenge = (await request(creator, api + '/code', {}, { email: 'pending@example.test' }))
        .data
      assert(challenge.file)
      await Promise.all(app.nodes.map((n) => app.shutdown(n)))
      const sums = await ledger(db)
      assert.equal(sums.room_results.count, 1)
      const expected = await verifyObjects(root, db)
      await db.end()
      db = undefined
      const file = join(root, 'drill.dump'),
        restored = join(root, 'restored')
      const ts = performance.now()
      app.pg.backup(file)
      await mkdir(restored, { mode: 0o700 })
      for (const area of ['drafts', 'released'])
        await cp(join(root, area), join(restored, area), { recursive: true })
      await mkdir(join(restored, 'uploads'))
      const backupMs = ms(ts)
      const begin = performance.now()
      const target = app.pg.restore(file)
      const fresh = await connect(target)
      db = fresh
      const actual = await ledger(db)
      assert.deepEqual(actual, sums)
      assert.deepEqual(await verifyObjects(restored, db), expected)
      await db.query('BEGIN')
      const retired = {}
      for (const table of ['login_challenges', 'player_sessions', 'preview_grants'])
        retired[table] = (await db.query('DELETE FROM ' + table)).rowCount
      await db.query('COMMIT')
      assert(retired.login_challenges > 0 && retired.player_sessions > 0)
      await app.start(0, target, restored)
      await request(player, slot, a, undefined, 401)
      const newLogin = await login(restored, player, 'host')
      assert.equal(a['x-player'], newLogin['x-player'])
      assert.deepEqual(await get(slot, newLogin), save)
      assert.equal((await get(current, newLogin)).winner, 1)
      assert.equal(await asset(), entry)
      await app.start(1, target, restored)
      const check = await parallel(8, () => request(player, slot, newLogin))
      assert(check.every((r) => r.data.revision === revision))
      assert.equal(new Set(check.map((r) => r.instance)).size, 2)
      const next = await get(api + '/games/webgl/runs', newLogin, { snapshot })
      const after = await get(slot, newLogin, {
        revision,
        score: revision + 1,
        run: next.id,
        data: '{"recovered":true}',
      })
      assert.equal(after.revision, revision + 1)
      assert.deepEqual(await get(slot, newLogin), after)
      const recovery = {
        backupMs,
        restoreMs: ms(begin),
        dumpBytes: (await stat(file)).size,
        ...expected,
        tables: Object.keys(sums).length,
        retired,
        unchanged: true,
        reauthenticated: true,
        settlements: actual.room_results.count,
        before: revision,
        after: after.revision,
        restoredNodes: 2,
      }
      console.log('P28 restored', recovery)
      return { snapshot, hotspot, failover, recovery }
    } finally {
      await stopWorker?.()
      await db?.end()
    }
  })
}
