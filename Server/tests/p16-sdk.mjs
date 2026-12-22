import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

/** Exercise the deployed player API with an existing login and the current canvas-2d release. */
export async function verifyPlatform({ origin, cookie, actor, snapshot }) {
  const base = new URL('/api/v1/player/', origin).href
  async function call(path, body, status = 200, guest = false) {
    const res = await fetch(base + path, {
      headers: {
        origin: new URL(origin).origin,
        ...(guest ? {} : { cookie, 'X-Player': actor }),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    assert.equal(res.status, status, path + ' ' + text.slice(0, 180))
    if (status === 200 && path.startsWith('platform/'))
      assert.match(res.headers.get('cache-control'), /no-store/)
    return JSON.parse(text)
  }
  const path = 'platform/canvas-2d'
  const query = path + '?snapshot=' + snapshot
  const board = (id) => call(query + '&board=' + id)
  const check = async () => (await call(query)).levels.find((l) => l.level === 'coast')
  const before = await check()
  const high = (await board('rings')).best ?? 0
  const low = (await board('first-ring')).best ?? Infinity
  const { id: run } = await call('games/canvas-2d/runs', { snapshot })
  const send = (request, status, overrides = {}) =>
    call(path, { snapshot, run, request, ...overrides }, status)
  const score = { kind: 'score', board: 'rings', score: 2 }
  const level = { kind: 'level', level: 'coast', passed: true, durationMs: 4600 }
  await call(path, { snapshot, run, request: score }, 401, true)
  await send(score, 409, { run: randomUUID() })
  await send(score, 409, { snapshot: '0'.repeat(64) })
  await send({ ...score, score: -1 }, 400)
  await send({ ...score, score: 50001 }, 400)
  await send({ ...score, board: 'undeclared' }, 400)
  await send({ ...level, durationMs: 0 }, 400)
  await send({ ...level, level: 'undeclared' }, 400)
  await call(query + '&board=undeclared', undefined, 400)

  const replay = await Promise.all(Array.from({ length: 8 }, () => send(level)))
  assert.ok(replay.every((r) => r.recorded === true))
  await send({ ...level, passed: false }, 409)
  const after = await check()
  assert.equal(after.attempts, before.attempts + 1)
  assert.equal(after.clears, before.clears + 1)
  assert.equal(after.bestMs, Math.min(before.bestMs ?? Infinity, level.durationMs))
  assert.ok(after.totalAttempts >= before.totalAttempts + 1)
  assert.ok(after.totalClears >= before.totalClears + 1)

  await Promise.all([1, 4, 2, 3, 2].map((n) => send({ ...score, score: n })))
  await Promise.all([2415, 1732, 5100].map((n) => send({ ...score, board: 'first-ring', score: n })))
  assert.equal((await board('rings')).best, Math.max(4, high))
  assert.equal((await board('first-ring')).best, Math.min(1732, low))
  const progress = await call(query)
  assert.deepEqual(progress.unlocked, ['pilot', 'ace'])
  const publicView = await call(query, undefined, 200, true)
  assert.equal(publicView.levels[0].attempts, 0)
  assert.deepEqual(publicView.unlocked, [])
  const publicBoard = await call(query + '&board=rings', undefined, 200, true)
  assert.equal(publicBoard.best, null)
  assert.ok(publicBoard.entries.length > 0 && publicBoard.entries.length <= 20)
  for (const [i, e] of publicBoard.entries.entries()) {
    assert.equal(e.mine, false)
    assert.deepEqual(Object.keys(e).sort(), ['mine', 'name', 'score'])
    if (i > 0) assert.ok(e.score <= publicBoard.entries[i - 1].score)
  }
  await call('runs/' + run, { millis: 4600, finished: true })
  await send(score, 409)
  return {
    levelRetries: replay.length,
    recorded: after.attempts - before.attempts,
    unlocked: progress.unlocked,
  }
}
