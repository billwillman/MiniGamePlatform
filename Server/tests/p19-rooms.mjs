import assert from 'node:assert/strict'
import pg from 'pg'
import { randomUUID, createHash } from 'node:crypto'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { cluster } from '../deploy/local.mjs'

const game = 'orbit-four-v1'
const start = (mode = 'quick', code) => ({ mode, game, nonce: randomUUID(), code })
const move = (revision, column) => ({ kind: 'drop', revision, column })
const leave = (revision) => ({ kind: 'leave', revision })
async function parallel(items, limit, fn) {
  const out = []
  let next = 0
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i], i)
      }
    }),
  )
  return out
}
const batch = (n, fn) => Promise.all(Array.from({ length: n }, fn))
function stats(times) {
  const sorted = times.slice().sort((a, b) => a - b)
  const at = (p) => Math.ceil(sorted[Math.ceil(sorted.length * p) - 1])
  return { requests: times.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }
}

export async function testRooms(ui = true, p27 = false) {
  const root = await mkdtemp(join(tmpdir(), 'flipplay-p19-check-'))
  const app = await cluster({
    root,
    port: p27 ? 5730 : 5560,
    pgPort: p27 ? 15730 : 15526,
    p19: true,
    p27,
  })
  const origin = app.origins[0],
    base = origin + '/api/v1/player'
  const sql = new pg.Client({ connectionString: app.pg.url })
  const instances = new Set()
  const headers = (user) => ({
    origin,
    'Content-Type': 'application/json',
    ...(user ? { cookie: user.cookie, 'x-player': user.id } : {}),
  })
  const fetchRoom = (user, path = '', body, signal = AbortSignal.timeout(12000)) =>
    fetch(base + '/rooms' + path, {
      method: body ? 'POST' : 'GET',
      headers: headers(user),
      body: JSON.stringify(body),
      signal,
    })
  let times
  const call = async (user, path = '', body, expected = 200) => {
    const t = performance.now()
    const r = await fetchRoom(user, path, body)
    const data = await r.text()
    instances.add(r.headers.get('x-flipplay-instance'))
    if (!expected) return r.status
    assert.equal(r.status, expected, path + ' ' + data.slice(0, 120))
    times?.push(performance.now() - t)
    return JSON.parse(data)
  }
  async function login(who) {
    const post = (url, data) =>
      fetch(base + url, { method: 'POST', headers: headers(), body: JSON.stringify(data) })
    const req = await post('/code', { email: who + '@example.test' })
    assert.equal(req.status, 200)
    const { id, file } = await req.json()
    const res = await post('/login', { id, code: await readFile(join(root, 'mail', file), 'utf8') })
    assert.equal(res.status, 200)
    return { id: (await res.json()).player.id, cookie: res.headers.get('set-cookie').split(';')[0] }
  }
  try {
    await sql.connect()
    const [a, b, c] = await Promise.all(['aria', 'luna', 'sol'].map(login))
    await call(null, '', undefined, 401)
    await call(a, '', { ...start(), game: 'unknown' }, 400)
    const req = start('friend')
    const retries = await batch(8, () => call(a, '', req))
    const room = retries[0],
      path = '/' + room.code
    assert.equal(new Set(retries.map((x) => x.code)).size, 1)
    assert.equal(room.phase, 'waiting')
    await call(a, '', start(), 409)
    await call(a, path, move(1, 2), 409)
    await call(a, '', { ...req, mode: 'quick' }, 409)
    await call(b, '/' + room.code.toLowerCase() + '!', undefined, 400)
    await sql.query('INSERT INTO blocks(owner,target) VALUES ($1,$2)', [a.id, c.id])
    await call(c, '', start('join', room.code), 404)
    await call(c, path, undefined, 404)
    await sql.query('DELETE FROM blocks WHERE owner=$1', [a.id])
    const race = await Promise.all([b, c].map((actor) => call(actor, '', start('join', room.code), 0)))
    assert.deepEqual(race.slice().sort(), [200, 409])
    const [rival, observer] = race[0] === 200 ? [b, c] : [c, b]
    const view = await call(observer, path)
    assert.equal(view.you, 0)
    assert.ok(!JSON.stringify(view).includes(a.id))
    await call(observer, path, move(2, 1), 403)
    await call(observer, path, leave(2), 403)
    await call(rival, path, move(2, 0), 409)
    await call(a, path, move(2, -1), 400)
    const drops = await batch(12, () => call(a, path, move(2, 3), 0))
    assert.equal(drops.filter((s) => s === 200).length, 1)
    assert.equal(drops.filter((s) => s === 409).length, 11)
    const cached = await call(rival, path)
    assert.equal(cached.cells[38], '1')
    assert.equal(cached.turn, 2)
    assert.equal((await call(a)).active, room.code)
    assert.equal(instances.size, 2)
    await app.shutdown(app.nodes[0])
    assert.equal((await call(a, path)).cells, cached.cells)
    await call(rival, path, move(3, 6))
    await app.start(0)
    assert.equal((await call(a, path)).revision, 4)
    for (const [i, col] of [2, 6, 1, 6].entries()) await call(i % 2 ? rival : a, path, move(4 + i, col))
    const finish = await batch(12, () => call(a, path, { ...move(8, 0), winner: 2, cells: 'forged' }, 0))
    assert.equal(finish.filter((n) => n === 200).length, 1)
    assert.equal(finish.filter((n) => n === 409).length, 11)
    const end = await call(observer, path)
    assert.equal(end.winner, 1)
    assert.equal(end.reason, 'four')
    assert.equal(end.line.length, 4)
    assert.equal((await call(a)).wins, 1)
    assert.equal((await call(a, '', req)).phase, 'ended')
    assert.equal((await call(rival)).played, 1)
    assert.equal((await call(observer)).played, 0)
    const begin = await call(a, '', start())
    assert.equal((await call(b, '', start())).code, begin.code)
    for (let i = 0; i < 6; i++) await call(i % 2 ? b : a, '/' + begin.code, move(2 + i, 0))
    await call(a, '/' + begin.code, move(8, 0), 409)
    const expire = (code) =>
      sql.query("UPDATE live_rooms SET deadline=now()-interval '1 second' WHERE code=$1", [code])
    await expire(begin.code)
    const overdue = await call(a, '/' + begin.code, move(8, 1), 0)
    assert.ok([200, 409].includes(overdue))
    assert.equal((await call(b, '/' + begin.code)).reason, 'timeout')
    assert.equal((await call(b, '/' + begin.code)).winner, 2)
    const wait = await call(a, '', start())
    await expire(wait.code)
    const until = Date.now() + 7000
    while ((await call(a)).active && Date.now() < until) await new Promise((r) => setTimeout(r, 200))
    assert.equal((await call(a)).active, null)
    assert.equal((await call(a, '/' + wait.code)).reason, 'expired')
    await expire(wait.code)
    while (
      Date.now() < until &&
      (await sql.query('SELECT 1 FROM live_rooms WHERE code=$1', [wait.code])).rowCount
    )
      await new Promise((r) => setTimeout(r, 200))
    await call(a, '/' + wait.code, undefined, 404)
    const cancel = await call(a, '', start())
    await call(a, '/' + cancel.code, leave(1))
    await call(a, '/' + cancel.code, leave(1), 409)
    assert.equal((await call(a)).played, 2)
    const giveUp = await call(a, '', start())
    await call(b, '', start())
    await call(b, '/' + giveUp.code, leave(2))
    assert.equal((await call(a, '/' + giveUp.code)).winner, 1)
    console.log(
      'PASS P19 two-node recovery, admission races, turn checks, timeout, cleanup, cancellation, single settlement',
    )
    if (ui) {
      const { testViews } = await import('../../Client/Player/tests/integration/p19-mobile.mjs')
      await testViews({ origin, a, b, c })
    }
    const diagonal = [0, 1, 1, 2, 3, 2, 2, 3, 4, 3, 3]
    for (const seq of [
      diagonal,
      diagonal.map((n) => 6 - n),
      [
        1, 3, 2, 3, 5, 4, 2, 5, 0, 6, 5, 4, 4, 5, 2, 3, 5, 1, 6, 0, 1, 5, 3, 3, 4, 4, 3, 4, 1, 2, 2, 0,
        1, 2, 0, 6, 6, 0, 0, 1, 6, 6,
      ],
    ]) {
      const host = await call(a, '', start())
      let r = await call(b, '', start())
      assert.equal(r.code, host.code)
      for (const col of seq) r = await call(r.turn === 1 ? a : b, '/' + r.code, move(r.revision, col))
      assert.equal(r.phase, 'ended')
      assert.equal(r.reason, seq.length === 42 ? 'draw' : 'four')
      assert.equal(r.winner, seq.length === 42 ? null : 1)
    }
    assert.equal((await call(a)).draws, 1)
    assert.equal((await call(b)).draws, 1)
    console.log('PASS both diagonal directions and 42-move draw')
    const clients = Array.from({ length: 128 }, (_, i) => ({ id: 'load-' + i, token: randomUUID() }))
    // Test-only fixtures in the disposable PostgreSQL cluster, never in the demo.
    await sql.query(
      "INSERT INTO players(id,name,email) SELECT id,id,id||'@example.test' FROM unnest($1::text[]) AS id",
      [clients.map((u) => u.id)],
    )
    await sql.query(
      "INSERT INTO player_sessions(owner,digest,expires) SELECT id,digest,now()+interval '1 hour' FROM unnest($1::text[],$2::text[]) AS f(id,digest)",
      [clients.map((u) => u.id), clients.map((u) => createHash('sha256').update(u.token).digest('hex'))],
    )
    const actors = clients.map((u) => ({
      id: u.id,
      cookie: 'flipplay_' + new URL(origin).port + '=' + u.token,
    }))
    times = []
    const matched = await parallel(actors, 24, (actor) => call(actor, '', start()))
    const matching = stats(times)
    const grouped = new Map()
    matched.forEach((r, i) => {
      if (!grouped.has(r.code)) grouped.set(r.code, [])
      grouped.get(r.code)[r.you - 1] = actors[i]
    })
    assert.equal(grouped.size, 64)
    const rooms = [...grouped]
    for (const [, pair] of rooms) assert.ok(pair[0] && pair[1])
    const [observed] = rooms[0]
    const abort = new AbortController()
    const signals = new Set()
    const streams = await parallel(actors.slice(0, 48), 12, async (actor) => {
      const response = await fetchRoom(actor, '/' + observed + '/events', undefined, abort.signal)
      assert.equal(response.status, 200)
      assert.ok(response.headers.get('x-flipplay-instance'))
      signals.add(response.headers.get('x-flipplay-instance'))
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      assert.match((await reader.read()).value, /data: 0/)
      return reader
    })
    assert.equal(signals.size, 2)
    const received = streams.map(async (reader) => {
      while (true) {
        const { value, done } = await reader.read()
        if (done) throw Error('Early stream close')
        if (value.includes('data: 3')) return performance.now()
      }
    })
    const expiry = setTimeout(() => abort.abort(), 9000)
    let fanout
    times = []
    try {
      const t = performance.now()
      const pushed = Promise.all(received)
      await call(rooms[0][1][0], '/' + observed, move(2, 1))
      fanout = stats((await pushed).map((n) => n - t))
    } finally {
      clearTimeout(expiry)
      abort.abort()
    }
    for (let i = 0; i < 7; i++) {
      await parallel(i ? rooms : rooms.slice(1), 24, async ([code, pair]) => {
        const result = await call(pair[i % 2], '/' + code, move(2 + i, i % 2 ? 4 : 1))
        if (i === 6) assert.equal(result.winner, 1)
      })
    }
    const moves = stats(times)
    const totals = (
      await sql.query("SELECT count(*)::int AS n FROM room_results WHERE first_player LIKE 'load-%'")
    ).rows[0]
    assert.equal(totals.n, 64)
    assert.equal((await sql.query("SELECT 1 FROM room_seats WHERE player LIKE 'load-%'")).rowCount, 0)
    const summary = {
      passed: true,
      nodes: instances.size,
      players: 128,
      rooms: 64,
      parallel: 24,
      settled: totals.n,
      matching,
      moves,
      fanout,
      simulatedMobile: ui,
    }
    console.log('PASS P19 concurrent rooms and two-node event propagation', JSON.stringify(summary))
    return summary
  } finally {
    await sql.end()
    await app.stop()
    if (root.startsWith(join(tmpdir(), 'flipplay-p19-check-')))
      await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 350 })
  }
}
