import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import WebSocket from 'ws'
import { setTimeout as delay } from 'node:timers/promises'
import { unzipSync, zipSync } from 'fflate'
import { chromium } from '@playwright/test'
import pg from 'pg'
import { cluster } from '../deploy/local.mjs'

const root = await mkdtemp(join(tmpdir(), 'flipplay-p37-'))
let app, sql, browser
const instances = new Set()
const account = '/api/v1/player'
const rooms = account + '/rooms/realtime/'
async function call(site, path, actor = {}, body, expected = 200) {
  const zip = Buffer.isBuffer(body)
  const headers = { origin: site, ...actor }
  if (body !== undefined) headers['content-type'] = zip ? 'application/zip' : 'application/json'
  const resp = await fetch(site + path, {
    headers,
    method: body === undefined ? 'GET' : 'POST',
    body: zip ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(18000),
  })
  if (path.startsWith(rooms)) instances.add(resp.headers.get('x-flipplay-instance'))
  const data = await resp.text()
  if (!expected) return resp.status
  assert.equal(resp.status, expected, path + ' ' + data.slice(0, 250))
  return JSON.parse(data)
}
async function login(site, name) {
  const { id, file } = await call(site, account + '/code', {}, { email: name + '@example.test' })
  const code = await readFile(join(root, 'mail', file), 'utf8')
  const resp = await fetch(site + account + '/login', {
    headers: { origin: site, 'content-type': 'application/json' },
    method: 'POST',
    body: JSON.stringify({ id, code }),
  })
  assert.equal(resp.status, 200)
  return {
    cookie: resp.headers.get('set-cookie').split(';')[0],
    'x-player': (await resp.json()).player.id,
  }
}
try {
  app = await cluster({
    root,
    port: 6470,
    pgPort: 16470,
    p27: true,
    p39: true,
    constrained: false,
    overrides: { P9_MAIL_PER_MINUTE: '90' },
  })
  const [player, admin, , creator] = app.origins
  sql = new pg.Client({ connectionString: app.pg.url })
  await sql.connect()
  const ops = { authorization: 'Bearer ' + (await readFile(join(root, 'operator.key'), 'utf8')).trim() }
  const applicant = await login(player, 'comet-author')
  await call(player, account + '/creator/apply', applicant, { reason: '实时联机压力测试' })
  const authors = '/api/v1/admin/operations/creators'
  const author = (await call(admin, authors, ops)).items.find((a) => a.id === applicant['x-player'])
  await call(admin, authors + '/' + author.id, ops, { revision: author.revision, status: 'active' })
  const owner = await login(creator, 'comet-author')
  async function publish(id, slow = false) {
    const bytes = await readFile('Server/dist-p39/samples/comet-dash.zip')
    const files = unzipSync(bytes)
    const manifest = JSON.parse(Buffer.from(files['game.json']).toString())
    manifest.id = id
    if (slow) manifest.multiplayer = { template: 'comet-v1', seats: 2, hz: 1 }
    const sdk = manifest.sdk
    sdk.ruleVersion = 37
    sdk.boards = Array.from({ length: 16 }, (_, i) => ({
      ...sdk.boards[0],
      id: i ? 'stars-' + i : 'stars',
    }))
    sdk.achievements = Array.from({ length: 32 }, (_, i) => ({
      ...sdk.achievements[0],
      id: 'spark-' + i,
    }))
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
  const slow = await publish('comet-slow', true)
  const people = []
  for (let i = 0; i < 36; i += 6)
    people.push(
      ...(await Promise.all(Array.from({ length: 6 }, (_, n) => login(player, 'comet-' + (i + n))))),
    )
  const who = people[0]
  const { snapshot } = fast
  const { id: run } = await call(player, account + '/games/comet-dash/runs', who, { snapshot })
  const board = account + '/platform/comet-dash'
  const results = await Promise.all(
    Array.from({ length: 16 }, (_, i) =>
      call(player, board, who, {
        snapshot,
        run,
        request: { kind: 'score', board: i ? 'stars-' + i : 'stars', score: 12 },
      }),
    ),
  )
  assert.equal(results[0].unlocked.length, 32)
  assert.equal(results[0].ruleVersion, 37)
  const progress = await call(player, board + '?snapshot=' + snapshot, who)
  assert.equal(progress.unlocked.length, 32)
  assert.equal(progress.ruleVersion, 37)
  await call(
    player,
    board,
    who,
    { snapshot, run, request: { kind: 'score', board: 'stars-16', score: 13 } },
    400,
  )
  console.log('16 boards, 32 achievements and rule version passed')
  const joinRoom = (code) => ({ action: 'join', code })
  const match = { action: 'match' }
  const issue = async (user, path) => (await call(player, path, user, {})).ticket
  await call(player, fast.community, {}, {}, 401)
  function connect(ticket, open) {
    const ws = new WebSocket(player.replace('http:', 'ws:') + rooms.slice(0, -1), { origin: player })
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
      if (state.drive && frame.phase === 'playing')
        state.send({ action: 'move', lane: frame.target, seq: frame.tick + 1 })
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
  const enter = async (user, path, open) => connect(await issue(user, path), open)
  const ticket = await issue(who, fast.community)
  const a = connect(ticket, match)
  await until(() => a.frame || a.close)
  assert.equal(a.frame?.you, 1, 'closed ' + a.close)
  const code = a.frame.code
  const duplicate = connect(ticket, match)
  await until(() => duplicate.close)
  assert.equal(duplicate.close, 4403)
  const wrong = await enter(people[1], fast.recommended, joinRoom(code))
  await until(() => wrong.close)
  assert.equal(wrong.close, 4404)
  const watcher = await enter(people[32], fast.community, { action: 'watch', code })
  await until(() => watcher.frame)
  assert.equal(watcher.frame.you, 0)
  watcher.send({ action: 'start' })
  await until(() => watcher.close)
  assert.equal(watcher.close, 4403)
  const peers = [
    a,
    ...(await Promise.all(people.slice(1, 32).map((p) => enter(p, fast.community, match)))),
  ]
  peers.forEach((p) => (p.drive = true))
  await until(() => peers.every((p) => p.frame?.phase === 'playing'))
  const started = Date.now()
  assert.equal(new Set(peers.map((p) => p.frame.you)).size, 32)
  assert.ok(
    peers.every((p) => p.frame.code === code && !p.frame.players.some((row) => row.owner || row.id)),
  )
  const full = await enter(people[32], fast.community, joinRoom(code))
  await until(() => full.close)
  assert.equal(full.close, 4404)
  const pair = await Promise.all(people.slice(32, 34).map((p) => enter(p, slow.recommended, match)))
  await until(() => pair.every((p) => p.frame?.phase === 'playing'))
  const seat = peers[31].frame.you
  peers[31].ws.terminate()
  peers[31] = await enter(people[31], fast.community, { action: 'resume' })
  peers[31].drive = true
  await until(() => peers[31].frame?.you === seat)
  assert.ok(peers.every((p) => p.frame.hz === 30))
  assert.equal(pair[0].frame.hz, 1)
  console.log(
    '32 player seats, duplicate ticket, capacity, spectator, release isolation, reconnect passed',
  )
  if (!process.argv.includes('--api-only')) {
    browser = await chromium.launch()
    await mobile(browser, player, people[34], people[35], fast.community)
  }
  await until(
    () =>
      peers.every((p) => p.frame?.phase === 'ended') && pair.every((p) => p.frame?.phase === 'ended'),
    26000,
  )
  const counts = peers.slice(0, -1).map((p) => p.frames.length)
  const minimum = Math.min(...counts)
  console.log({
    minimum,
    maximum: Math.max(...counts),
    slow: pair[0].frames.length,
    elapsed: Date.now() - started,
    instances: instances.size,
  })
  assert.ok(minimum >= 520)
  assert.equal(pair[0].frames.length, 20)
  assert.equal(peers[0].frame.tick, 600)
  assert.ok(peers[0].frame.players.every((p) => p.score >= 17 && p.score <= 20))
  const rows = await sql.query('SELECT * FROM realtime_results WHERE code=$1', [code])
  assert.equal(rows.rowCount, 1)
  assert.equal(rows.rows[0].participants.length, 32)
  assert.deepEqual(rows.rows[0].winners, peers[0].frame.winners)
  assert.equal(instances.size, 2)
  console.log('Realtime scoring and single settlement passed')
  const reopened = await enter(people[0], fast.community, { action: 'create' })
  await until(() => reopened.frame?.phase === 'waiting')
  await call(creator, '/api/v1/creator/games/comet-dash/decision', owner, {
    action: 'withdraw',
    revision: fast.revision,
    snapshot,
  })
  await until(() => reopened.close)
  assert.equal(reopened.close, 4404)
  await call(player, fast.community, who, {}, 404)
  console.log('Live community withdrawal removed the room')
} finally {
  await browser?.close()
  await sql?.end()
  await app?.stop()
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
}

async function mobile(browser, player, user, other, path) {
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
  let moves = 0,
    latest
  page.on('websocket', (socket) => {
    if (!socket.url().endsWith('/rooms/realtime')) return
    socket.on('framesent', ({ payload }) => {
      if (JSON.parse(String(payload)).action === 'move') moves++
    })
    socket.on('framereceived', ({ payload }) => {
      latest = JSON.parse(String(payload)).frame
    })
  })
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
  const pane = page.locator('#pane')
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
  await tap(245, 242)
  await delay(500)
  await tap(90, 242)
  const link = await page.getByLabel('房间链接').inputValue()
  assert.match(link, /comet-dash\?room=[A-F0-9]{12}$/)
  await page.getByRole('button', { name: '关闭', exact: true }).tap()
  await mkdir('test-results/p37', { recursive: true })
  await pane.screenshot({ path: 'test-results/p37/portrait.png' })
  const guest = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    locale: 'zh-CN',
    deviceScaleFactor: 1,
  })
  const [accountName, accountValue] = other.cookie.split('=')
  await guest.addCookies([{ url: player, name: accountName, value: accountValue }])
  const second = await guest.newPage()
  second.setDefaultTimeout(6500)
  const guestReady = second.waitForResponse((r) => r.url().startsWith(player + path))
  await second.goto(link)
  await second.getByRole('button', { name: '开始游戏' }).tap()
  assert.equal((await guestReady).status(), 200)
  await delay(500)
  assert.equal(latest.players.length, 2)
  await tap(90, 299)
  await delay(450)
  assert.equal(latest.phase, 'playing')
  await tap(44, 130)
  await delay(350)
  assert.equal(moves, 1)
  assert.equal(latest.players[latest.you - 1].lane, 0)
  await second.locator('#pane').screenshot({ path: 'test-results/p37/playing.png' })
  await page.setViewportSize({ width: 844, height: 390 })
  await delay(300)
  await tap(300, 135)
  await delay(350)
  assert.equal(latest.players[latest.you - 1].lane, 4)
  await pane.screenshot({ path: 'test-results/p37/landscape.png' })
  await guest.close()
  await context.close()
  console.log(
    'Mock microphone denial, simulated camera cancellation, two mobile users, invite, move and rotation passed',
  )
}
