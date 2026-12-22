import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { unzipSync, zipSync } from 'fflate'
import { chromium } from '@playwright/test'
import pg from 'pg'
import { cluster } from '../deploy/local.mjs'

const root = await mkdtemp(join(tmpdir(), 'flipplay-p25-'))
let app, sql, browser
const instances = new Set()
const account = '/api/v1/player'
const rooms = account + '/rooms/releases/'
const enter = (action, code) => ({ action, code, nonce: randomUUID() })
const bid = (round, amount) => ({ action: 'bid', round, amount })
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
  app = await cluster({ root, port: 5680, pgPort: 15538, p27: true })
  const [player, admin, , creator] = app.origins
  sql = new pg.Client({ connectionString: app.pg.url })
  await sql.connect()
  const ops = { authorization: 'Bearer ' + (await readFile(join(root, 'operator.key'), 'utf8')).trim() }
  const applicant = await login(player, 'rally-author')
  await call(player, account + '/creator/apply', applicant, { reason: '验证双人和四人联机样例' })
  const authors = '/api/v1/admin/operations/creators'
  const author = (await call(admin, authors, ops)).items.find((a) => a.id === applicant['x-player'])
  await call(admin, authors + '/' + author.id, ops, { revision: author.revision, status: 'active' })
  const owner = await login(creator, 'rally-author')
  async function publish(id, update = false) {
    const bytes = await readFile('Server/dist-p27/samples/' + id + '.zip')
    const files = unzipSync(bytes)
    const manifest = JSON.parse(Buffer.from(files['game.json']).toString())
    const zip = update
      ? Buffer.from(
          zipSync({
            ...files,
            'game.json': Buffer.from(JSON.stringify({ ...manifest, title: manifest.title + ' II' })),
          }),
        )
      : bytes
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
    for (const action of update ? ['community'] : ['community', 'submit', 'approve']) {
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
      community: rooms + 'community/' + id + '/' + snapshot,
      recommended: rooms + 'recommended/' + id + '/' + snapshot,
    }
  }
  const sun = await publish('sun-rally'),
    tide = await publish('tide-rally')
  const people = await Promise.all(['ada', 'bob', 'chris', 'dee', 'eva'].map((v) => login(player, v)))
  const [a, b, c, d, e] = people
  const get = (who, path, expected) => call(player, path, who, undefined, expected)
  const post = (who, path, body, expected) => call(player, path, who, body, expected)
  assert.equal(await get(a, sun.community), null)
  await get({}, sun.community, 401)
  const action = enter('create')
  const starters = await Promise.all(Array.from({ length: 8 }, () => post(a, sun.community, action)))
  const { code } = starters[0]
  assert.ok(starters.every((r) => r.code === code && r.you === 1))
  const path = sun.community + '/' + code
  await post(b, sun.recommended, enter('join', code), 404)
  await post(b, tide.community, enter('join', code), 404)
  await get(b, sun.recommended + '/' + code, 404)
  await post(a, sun.community, { ...action, action: 'match' }, 409)
  const stream = await fetch(player + path + '/events', {
    headers: { ...c, origin: player },
    signal: AbortSignal.timeout(7500),
  })
  assert.match(stream.headers.get('content-type'), /text\/event-stream/)
  const reader = stream.body.getReader()
  assert.match(Buffer.from((await reader.read()).value).toString(), /data: 0/)
  const second = await post(b, sun.community, enter('join', code))
  assert.equal(second.phase, 'playing')
  assert.match(Buffer.from((await reader.read()).value).toString(), /data: 2/)
  await reader.cancel()
  await post(c, sun.community, enter('join', code), 409)
  await post(c, path, bid(1, 1), 403)
  await post(c, path, { action: 'leave', revision: 2 }, 403)
  await post(a, path, bid(1, 6), 400)
  const first = await post(a, path, bid(1, 5))
  assert.equal(first.players[0].energy, 9)
  const watch = await get(c, path)
  assert.equal(watch.you, 0)
  assert.equal(watch.players[0].submitted, true)
  assert.equal(watch.players[0].bid, undefined)
  assert.equal(watch.players[0].id, undefined)
  assert.deepEqual(watch.last, [])
  assert.equal((await get(a, sun.community)).revision, first.revision)
  await post(a, path, bid(1, 3), 409)
  assert.deepEqual((await post(b, path, bid(1, 2))).last, [5, 2])
  await post(a, path, bid(2, 4), 400)
  await Promise.all([post(a, path, bid(2, 2)), post(b, path, bid(2, 4))])
  await post(a, path, bid(3, 2))
  const final = await Promise.all(Array.from({ length: 12 }, () => post(b, path, bid(3, 3))))
  assert.ok(final.every((r) => r.phase === 'ended' && r.winners.join() === '2'))
  assert.equal((await sql.query('SELECT 1 FROM rally_results WHERE code=$1', [code])).rowCount, 1)
  assert.equal(await get(a, sun.community), null)
  assert.equal((await post(a, sun.community, action)).phase, 'ended')
  const active = await Promise.all([a, b, c, d].map((w) => post(w, tide.recommended, enter('match'))))
  assert.equal(new Set(active.map((r) => r.code)).size, 1)
  const table = tide.recommended + '/' + active[0].code
  const extra = await post(e, tide.community, enter('match'))
  assert.notEqual(extra.code, active[0].code)
  await post(e, tide.community + '/' + extra.code, { action: 'leave', revision: extra.revision })
  for (let round = 1; round <= 3; round++)
    await Promise.all([a, b, c, d].map((w) => post(w, table, bid(round, 3))))
  assert.deepEqual((await get(e, table)).winners, [1, 2, 3, 4])
  const duel = await post(a, sun.recommended, enter('match'))
  await post(b, sun.recommended, enter('match'))
  const match = sun.recommended + '/' + duel.code
  await post(b, match, bid(1, 3))
  await sql.query("UPDATE rally_rooms SET deadline=now()-interval '1 second' WHERE code=$1", [duel.code])
  assert.deepEqual((await get(a, match)).winners, [2])
  const old = await post(a, sun.community, enter('create'))
  await post(b, sun.community, enter('join', old.code))
  assert.equal((await get(a, account + '/rooms')).active, null)
  const next = await publish('sun-rally', true)
  await get(a, sun.community, 404)
  await post(b, next.community, enter('join', old.code), 404)
  assert.equal(await get(a, next.community), null)
  await sql.query("UPDATE rally_rooms SET deadline=now()-interval '1 second' WHERE code=$1", [old.code])
  for (let n = 0; n < 30; n++) {
    const {
      rows: [room],
    } = await sql.query("SELECT state->>'reason' reason FROM rally_rooms WHERE code=$1", [old.code])
    if (room.reason === 'withdrawn') break
    await delay(150)
  }
  assert.equal((await sql.query('SELECT 1 FROM rally_seats WHERE room=$1', [old.code])).rowCount, 0)
  assert.equal((await sql.query('SELECT 1 FROM rally_results WHERE code=$1', [old.code])).rowCount, 0)
  assert.equal(instances.size, 2)
  console.log('Rally checks passed', instances)
  if (!process.argv.includes('--api-only')) {
    browser = await chromium.launch()
    const shot = 'test-results/p25'
    await mkdir(shot, { recursive: true })
    async function mobile(user, link) {
      const ctx = await browser.newContext({
        isMobile: true,
        hasTouch: true,
        viewport: { width: 390, height: 844 },
        locale: 'zh-CN',
        deviceScaleFactor: 1,
      })
      const [name, value] = user.cookie.split('=')
      await ctx.addCookies([{ url: player, name, value }])
      const page = await ctx.newPage()
      page.setDefaultTimeout(8500)
      page.on('pageerror', (err) => console.error(err.message))
      await page.goto(link)
      const ready = page.waitForResponse(
        (r) => r.url().startsWith(player + next.community) && !r.url().endsWith('/events'),
      )
      await page.getByRole('button', { name: '开始游戏' }).tap()
      const reply = await ready
      assert.equal(reply.status(), 200)
      await delay(400)
      return { page, reply }
    }
    const { page } = await mobile(a, player + '/p/sun-rally')
    const pane = page.locator('#pane')
    await pane.screenshot({ path: shot + '/lobby.png' })
    const box = await pane.boundingBox()
    const tap = (x, y) => page.touchscreen.tap(box.x + box.width * x, box.y + box.height * y)
    const created = page.waitForResponse(
      (r) => r.url().startsWith(player + next.community) && r.request().method() === 'POST',
    )
    await tap(0.74, 0.76)
    const host = await (await created).json()
    assert.equal(host.phase, 'waiting')
    await delay(420)
    await tap(0.22, 0.67)
    const invite = await page.getByLabel('房间链接').inputValue()
    assert.equal(invite, player + '/p/sun-rally?room=' + host.code)
    await page.getByRole('button', { name: '关闭', exact: true }).tap()
    const viewer = await mobile(c, invite + '&watch=1')
    assert.equal((await viewer.reply.json()).you, 0)
    const guest = await mobile(b, invite)
    assert.equal((await guest.reply.json()).you, 2)
    await delay(350)
    await pane.screenshot({ path: shot + '/playing.png' })
    const placed = page.waitForResponse(
      (r) => r.url().includes('/' + host.code) && r.request().method() === 'POST',
    )
    await tap(0.5, 0.655)
    assert.equal((await (await placed).json()).players[0].submitted, true)
    await guest.page.setViewportSize({ width: 844, height: 390 })
    await delay(350)
    await guest.page.locator('#pane').screenshot({ path: shot + '/landscape.png' })
    console.log('mobile invitation, spectator, bid and landscape checks passed')
  }
} finally {
  await browser?.close()
  await sql?.end()
  await app?.stop()
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
}
