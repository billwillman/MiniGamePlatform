import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import WebSocket from 'ws'
import { setTimeout as delay } from 'node:timers/promises'
import { unzipSync, zipSync } from 'fflate'
import { chromium } from '@playwright/test'
import pg from 'pg'
import { transformWithEsbuild } from 'vite'
import { gameLab } from './p50-game-lab.mjs'

const root = await mkdtemp(join(tmpdir(), 'flipplay-p48-'))
let app, sql, browser
try {
  const source = 'Common/GameSdk/src/gamepad.ts'
  const mapping = await transformWithEsbuild(await readFile(source, 'utf8'), source, { format: 'esm' })
  const { mapGamepad } = await import(
    'data:text/javascript;base64,' + Buffer.from(mapping.code).toString('base64')
  )
  const pad = { connected: true, axes: [-0.6, 0.3], buttons: [1, ...Array(13).fill(0), 1] }
  assert.deepEqual(mapGamepad(pad, { 0: 'jump' }), ['jump', 'ArrowLeft'])
  assert.deepEqual(mapGamepad({ ...pad, connected: false }), [])
  const services = await gameLab(root)
  app = services.app
  const { account, rooms, player, admin, creator, login, owner, ops, call } = services
  sql = new pg.Client({ connectionString: app.pg.url })
  await sql.connect()
  async function publish(id) {
    const bytes = await readFile('Server/dist-p50/samples/' + id + '.zip')
    const files = unzipSync(bytes)
    const manifest = JSON.parse(Buffer.from(files['game.json']).toString())
    manifest.id = id
    const sdk = manifest.sdk
    sdk.ruleVersion = 44
    sdk.levels.push({ id: 'trail', title: '试跑' })
    sdk.achievements.push({ id: 'twice', title: '再试一次', kind: 'attempts', level: 'trail', threshold: 2 })
    sdk.achievements.push(
      { id: 'gather', kind: 'collect', title: '收集', threshold: 2 },
      { id: 'lap', kind: 'count', title: '累计', threshold: 10 },
      { id: 'first', kind: 'event', title: '初玩', threshold: 1 },
    )
    const zip = Buffer.from(zipSync({ ...files, 'game.json': Buffer.from(JSON.stringify(manifest)) }))
    const path = '/api/v1/creator/games/' + id
    const result = await call(creator, '/api/v1/creator/uploads', owner, zip)
    const snapshot = result.snapshot
    let revision = result.revision
    const until = Date.now() + 45000
    for (;;) {
      const checks = await call(creator, path + '/' + snapshot + '/checks', owner)
      if (checks.state === 'pass') break
      assert.ok(
        checks.state !== 'failed' && Date.now() < until,
        JSON.stringify({ ...checks, image: undefined }).slice(0, 1200),
      )
      await delay(400)
    }
    for (const action of ['community', 'submit', 'approve']) {
      const approved = action === 'approve'
      const res = await call(
        approved ? admin : creator,
        approved ? '/api/v1/admin/review/' + id + '/decision' : path + '/decision',
        approved ? ops : owner,
        { action, snapshot, revision },
      )
      revision = res.revision
    }
    console.log('trial and publication', id, snapshot.slice(0, 8))
    return {
      snapshot,
      revision,
      community: rooms + 'community/' + id + '/' + snapshot,
      recommended: rooms + 'recommended/' + id + '/' + snapshot,
    }
  }

  const fast = await publish('comet-dash')
  const drift = await publish('comet-drift')
  const people = []
  for (let i = 0; i < 24; i += 8)
    people.push(
      ...(await Promise.all(Array.from({ length: 8 }, (_, n) => login(player, 'room-' + (i + n))))),
    )
  const [who, other] = people
  const { snapshot } = fast
  const board = account + '/platform/comet-dash'
  const runFor = async (user) =>
    (await call(player, account + '/games/comet-dash/runs', user, { snapshot })).id
  const run = await runFor(who)
  const write = (request, expected = 200) =>
    call(player, board, who, { run, snapshot, request }, expected)
  const event = (award, eventId, amount = 1) => ({ kind: 'award', award, eventId, amount })
  const began = performance.now()
  const credits = await Promise.all(Array.from({ length: 12 }, () => write(event('lap', 'b', 4))))
  assert.equal(credits.filter((x) => x.added).length, 1)
  assert.equal(
    credits.every((x) => x.total === 4),
    true,
  )
  console.log('12 Racing writes, single credit, elapsed ms', Math.round(performance.now() - began))
  await write(event('lap', 'b', 1), 409)
  await write(event('lap', 'a', 6))
  await write(event('gather', 'red'))
  assert.equal((await write(event('gather', 'red'))).total, 1)
  assert.equal((await write(event('gather', 'blue'))).earned, true)
  await write(event('first', 'one'))
  await write(event('first', 'two'))
  const stage = (attempt, passed) => ({ kind: 'level', level: 'trail', attempt, durationMs: 25, passed })
  await Promise.all([stage(2, true), stage(1, false), stage(2, true)].map((input) => write(input)))
  await write(stage(1, true), 409)
  const progress = await call(player, board + '?snapshot=' + snapshot, who)
  assert.deepEqual(progress.unlocked.sort(), ['first', 'gather', 'lap', 'twice'])
  assert.equal(progress.levels[0].attempts, 2)
  assert.equal(progress.levels[0].totalClears, 1)
  const score = (value) => ({ kind: 'score', board: 'stars', score: value })
  const query = board + '?snapshot=' + snapshot + '&board=stars'
  const read = async (period, following = false) =>
    (
      await call(player, query + '&period=' + period + (following ? '&following=1' : ''), who)
    ).entries.map((x) => x.score)
  await write(score(12))
  await call(player, board, other, { run: await runFor(other), snapshot, request: score(16) })
  for (const p of ['all', 'day', 'week', 'month']) assert.deepEqual(await read(p), [16, 12])
  assert.deepEqual(await read('all', true), [12])
  await sql.query('INSERT INTO follows(owner,target) VALUES($1,$2)', [
    who['x-player'],
    other['x-player'],
  ])
  assert.deepEqual(await read('week', true), [16, 12])
  const goals = async () => (await call(player, query + '&rivals=1', who)).targets
  assert.deepEqual(await goals(), [16])
  await sql.query("INSERT INTO player_target_optouts(owner,game) VALUES ($1,'comet-dash')", [
    who['x-player'],
  ])
  assert.deepEqual(await goals(), [])
  await sql.query(
    "INSERT INTO player_privacy(owner,boards) VALUES ($1,'private') ON CONFLICT(owner) DO UPDATE SET boards='private'",
    [other['x-player']],
  )
  assert.deepEqual(await read('all', true), [12])
  assert.deepEqual(await read('day'), [12])
  await sql.query('UPDATE runs SET finished=true WHERE id=$1', [run])
  const replay = (ruleVersion, value, expected) =>
    call(
      player,
      board,
      who,
      { run, snapshot, request: score(value), replay: true, ruleVersion },
      expected,
    )
  await replay(43, 12, 409)
  await replay(44, 12, 200)
  await replay(44, 13, 409)
  await sql.query(
    "UPDATE sdk_periods SET window_start=window_start - 1 WHERE period='day' AND owner=$1",
    [who['x-player']],
  )
  assert.deepEqual(await read('day'), [])
  await call(player, board, who, { run: await runFor(who), snapshot, request: score(3) })
  assert.deepEqual(await read('day'), [3])
  assert.deepEqual(await read('all'), [12])
  await call(player, query + '&period=quarter', who, undefined, 400)
  console.log('UTC rollover fixture, following and privacy, replays, event idempotency passed')
  const invite = '/api/v1/creator/games/comet-dash/' + snapshot + '/playtests'
  const { token } = await call(creator, invite, owner, { action: 'create', hours: 1 })
  const test = rooms + 'test/comet-dash/' + snapshot
  function connect({ ticket, shard }, open) {
    const ws = new WebSocket(
      player.replace('http:', 'ws:') + rooms.slice(0, -1) + (shard ? '?shard=1' : ''),
      { origin: player },
    )
    const state = { ws, count: 0, send: (v) => ws.send(JSON.stringify(v)), frames: [], close: undefined }
    ws.on('error', (err) => {
      state.error = err.message
    })
    ws.on('close', (code) => (state.close = code))
    ws.on('open', () => state.send({ ticket, open }))
    ws.on('message', (bytes) => {
      const { frame } = JSON.parse(bytes)
      if (!frame) return
      state.frame = frame
      state.count++
      if (frame.tick > 0 && state.frames.at(-1) !== frame.tick) state.frames.push(frame.tick)
      if (frame.tick > 0 && frame.phase === 'playing' && frame.tick !== state.sent) {
        state.sent = frame.tick
        state.send({
          action: 'move',
          lane: frame.template === 'drift-v1' ? (frame.target + 1) % 5 : frame.target,
          seq: frame.tick + 1,
        })
      }
    })
    return state
  }
  async function until(test, ms = 6000) {
    const end = Date.now() + ms
    while (!test()) {
      if (Date.now() >= end) throw Error('Timed out: ' + test.toString())
      await delay(25)
    }
  }
  const enter = async (user, path, open) =>
    connect(await call(player, path, user, path === test ? { token } : {}), open)
  const matches = []
  async function create(path, members) {
    const host = await enter(members[0], path, { action: 'create' })
    await until(() => host.frame || host.close)
    assert.equal(host.frame?.you, 1, 'Host failure ' + host.close + ' ' + host.error)
    const { code } = host.frame
    const peers = [
      host,
      ...(await Promise.all(members.slice(1).map((x) => enter(x, path, { action: 'join', code })))),
    ]
    await until(() => peers.every((x) => x.frame?.players.length === members.length))
    const match = { path, members, code, peers }
    matches.push(match)
    return match
  }
  const fastRoom = await create(fast.recommended, people.slice(0, 15))
  const quiet = await create(drift.community, people.slice(15, 21))
  const practice = await create(test, people.slice(21, 23))
  const wrong = await enter(people.at(-1), fast.recommended, { action: 'join', code: practice.code })
  await until(() => wrong.close)
  assert.equal(wrong.close, 4404)
  assert.deepEqual(
    app.referee.stats().map((x) => x.rooms),
    [2, 1],
  )
  browser = await chromium.launch()
  const context = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 320, height: 568 },
    locale: 'zh-CN',
    deviceScaleFactor: 1,
  })
  const [name, value] = people.at(-1).cookie.split('=')
  await context.addCookies([{ url: player, name, value }])
  const page = await context.newPage()
  let latest,
    received = 0
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      const message = JSON.parse(String(payload))
      if (message.frame) {
        latest = message.frame
        received++
      }
    }),
  )
  page.on('pageerror', (e) => console.log('Page error', e.message.slice(0, 80)))
  page.setDefaultTimeout(6500)
  await page.goto(player + '/?playtest=' + token + '&room=' + practice.code + '&watch=1')
  await mkdir('test-results/p50/games', { recursive: true })
  await page
    .getByRole('button', { name: '进入联测' })
    .tap()
    .catch(async (e) => {
      console.log('page status', (await page.locator('body').innerText()).slice(0, 80))
      throw e
    })
  await until(() => latest)
  assert.equal(latest.you, 0)
  assert.equal(latest.code, practice.code)
  const started = performance.now()
  for (const m of matches) m.peers[0].send({ action: 'start' })
  await until(() => matches.every((m) => m.peers[0].frame.tick > 45))
  await page.screenshot({ path: 'test-results/p50/games/watch320.png' })
  const savedTick = fastRoom.peers[0].frame.tick
  const before = quiet.peers[0].frame.tick
  const beforeLoss = performance.now()
  assert.equal(app.referee.interrupt(0), true)
  await until(() => app.referee.stats()[0].starts === 2 && app.referee.stats()[0].online)
  for (const m of [fastRoom, practice]) {
    const previous = m.peers
    m.peers = await Promise.all(m.members.map((x) => enter(x, m.path, { action: 'resume' })))
    await until(() => m.peers.every((p) => p.frame?.phase === 'playing'))
    for (const [i, p] of m.peers.entries()) {
      assert.equal(p.frame.code, m.code)
      assert.equal(p.frame.you, previous[i].frame.you)
      assert.ok(p.frame.tick >= previous[i].frame.tick - 8)
      assert.ok(p.frame.players[p.frame.you - 1].score > 0)
    }
  }
  const recovered = performance.now() - beforeLoss
  await until(() => latest.tick > savedTick + 10)
  assert.equal(latest.code, practice.code)
  assert.ok(quiet.peers[0].frame.tick > before)
  assert.equal(app.referee.stats()[1].starts, 1)
  console.log(
    '17 reconnects ms',
    Math.round(recovered),
    'plus browser auto resume, sharded exit recovery',
    app.referee.stats(),
  )
  await page.setViewportSize({ width: 844, height: 390 })
  await delay(450)
  await page.screenshot({ path: 'test-results/p50/games/watch844.png' })
  await until(() => matches.every((m) => m.peers.every((p) => p.frame?.phase === 'ended')), 25000).catch(
    async (e) => {
      console.log(
        matches.map((m) =>
          m.peers.map((x) => [x.close, x.frame.tick, x.frame.phase].join('/')).join(','),
        ),
        await sql.query('SELECT * FROM realtime_results').then((v) => v.rowCount),
        await sql.query('SELECT * FROM realtime_practice').then((v) => v.rowCount),
      )
      throw e
    },
  )
  for (const m of matches) {
    const frame = m.peers[0].frame
    assert.equal(frame.tick, 20 * frame.hz)
    assert.ok(frame.players.every((p) => p.score >= 18 && p.score <= 20))
  }
  const formal = (await sql.query('SELECT code FROM realtime_results')).rows
  const testing = (await sql.query('SELECT code FROM realtime_practice')).rows
  assert.deepEqual(formal.map((x) => x.code).sort(), [fastRoom.code, quiet.code].sort())
  assert.deepEqual(
    testing.map((x) => x.code),
    [practice.code],
  )
  await call(creator, invite, owner, {
    action: 'revoke',
    hash: createHash('sha256').update(token).digest('hex'),
  })
  await call(player, test, who, { token }, 404)
  console.log(
    '23 players + Chromium watcher, ms',
    Math.round(performance.now() - started),
    'observed frames',
    received,
    'formal',
    formal.length,
    'practice',
    testing.length,
  )
  await controls(browser, player, who, fast.community)
} finally {
  await browser?.close()
  await sql?.end()
  await app?.stop()
  if (root.startsWith(join(tmpdir(), 'flipplay-p48-')))
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
}

async function controls(browser, player, user, path) {
  const context = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    locale: 'zh-CN',
    deviceScaleFactor: 1,
  })
  const [name, value] = user.cookie.split('=')
  await context.addCookies([{ url: player, name, value }])
  const page = await context.newPage()
  page.setDefaultTimeout(6500)
  await page.addInitScript(() => {
    window.mediaRequests = 0
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async (options) => {
          window.mediaRequests++
          if (options.audio) throw new DOMException('Test denial', 'NotAllowedError')
          const canvas = document.createElement('canvas')
          canvas.width = 32
          canvas.height = 24
          const ctx = canvas.getContext('2d')
          const stream = canvas.captureStream(10)
          setInterval(() => {
            ctx.fillStyle = Date.now() % 1000 < 500 ? '#fff' : '#000'
            ctx.fillRect(0, 0, 32, 24)
          }, 100)
          window.fakeVideo = stream
          return stream
        },
      },
    })
  })
  page.on('pageerror', (e) => console.error(e.message))
  await page.goto(player + '/p/comet-dash')
  const ready = page.waitForResponse((r) => r.url().startsWith(player + path))
  await page.getByRole('button', { name: '开始游戏' }).tap()
  assert.equal((await ready).status(), 200)
  await delay(500)
  const pane = page.locator('#pane, .pane:not(.standby)').first()
  const tap = async (x, y) => {
    const box = await pane.boundingBox()
    const z = Math.min(box.width / 344, box.height / 336, 1.65)
    await page.touchscreen.tap(
      box.x + box.width / 2 + z * (x - 172),
      box.y + box.height / 2 + z * (y - 168),
    )
  }
  assert.equal(await page.evaluate(() => window.mediaRequests), 0)
  await tap(90, 299)
  await page.getByText('本次允许').tap()
  await page.waitForFunction(() => window.mediaRequests === 1)
  await delay(1100)
  await tap(240, 299)
  await page.getByText('本次允许').tap()
  await page.getByText('关闭摄像头').waitFor()
  await page.getByText('关闭摄像头').tap()
  await page.waitForFunction(() => window.fakeVideo.getTracks().every((t) => t.readyState === 'ended'))
  await context.close()
  console.log('Mobile SDK denial and camera shutdown passed')
}
