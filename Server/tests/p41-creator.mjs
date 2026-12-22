import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { zipSync, unzipSync } from 'fflate'
import pg from 'pg'
import { cluster } from '../deploy/local.mjs'

const root = await mkdtemp(join(tmpdir(), 'flipplay-creator-'))
const out = 'test-results/p50/creator'
const instances = new Set()
let app, browser, secondBrowser, db
async function request(origin, path, headers = {}, body, status = 200) {
  const file = Buffer.isBuffer(body)
  const response = await fetch(origin + '/api/v1/' + path, {
    headers: {
      ...headers,
      origin,
      ...(body === undefined ? {} : { 'content-type': file ? 'application/zip' : 'application/json' }),
    },
    method: body === undefined ? 'GET' : 'POST',
    body: file ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  instances.add(response.headers.get('x-flipplay-instance'))
  const text = await response.text()
  if (!status) return response.status
  assert.equal(response.status, status, path + ' ' + text.slice(0, 160))
  return JSON.parse(text)
}
async function login(origin, who) {
  const { id, file } = await request(origin, 'player/code', {}, { email: who + '@example.test' })
  const code = await readFile(join(root, 'mail', file), 'utf8')
  const r = await fetch(origin + '/api/v1/player/login', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ id, code }),
  })
  assert.equal(r.status, 200)
  return { cookie: r.headers.get('set-cookie').split(';')[0], 'x-player': (await r.json()).player.id }
}
const role = async (name) => ({
  authorization: 'Bearer ' + (await readFile(join(root, name + '.key'), 'utf8')).trim(),
})
const race = async (fn) => {
  const statuses = await Promise.all([fn(), fn()])
  assert.deepEqual(statuses.sort(), [200, 409])
}
try {
  await mkdir(out, { recursive: true })
  app = await cluster({
    root,
    p27: true,
    p39: true,
    p50: true,
    port: 6620,
    pgPort: 16620,
    constrained: false,
  })
  const [player, admin, , creator] = app.origins
  const [operator, reviewer, analyst] = await Promise.all(['operator', 'reviewer', 'analyst'].map(role))
  const [applicant, a, b] = await Promise.all([
    login(player, 'artist'),
    login(player, 'friend'),
    login(player, 'visitor'),
  ])
  const ops = 'admin/operations/'
  async function approve(user, name) {
    await request(player, 'player/creator/apply', user, { reason: '产品体验测试' })
    const row = (await request(admin, ops + 'creators', operator)).items.find(
      (v) => v.id === user['x-player'],
    )
    await request(admin, ops + 'creators/' + row.id, operator, {
      status: 'active',
      revision: row.revision,
    })
    return login(creator, name)
  }
  const owner = await approve(applicant, 'artist')
  const other = await approve(b, 'visitor')
  const creatorId = owner['x-player']
  const source = unzipSync(await readFile('Server/dist-p50/samples/canvas-2d.zip'))
  const id = 'orbit-lab',
    game = 'creator/games/' + id,
    review = 'admin/review/' + id
  const upload = async (key, title = '测试作品 ' + key) => {
    const manifest = {
      ...JSON.parse(Buffer.from(source['game.json']).toString()),
      id: key,
      title,
      locales: {
        en: {
          title: 'Orbit demo',
          hint: 'Try this',
          ui: { points: 'Score {points}', resume: 'Continue' },
        },
        ja: { title: 'テスト', hint: 'タップ', ui: { points: 'スコア {score}' } },
      },
    }
    const archive = Buffer.from(
      zipSync({ ...source, 'game.json': Buffer.from(JSON.stringify(manifest)) }),
    )
    return request(creator, 'creator/uploads', owner, archive)
  }
  const { snapshot, revision: initial } = await upload(id)
  const path = game + '/' + snapshot
  const checks = async (key = path) => {
    for (let i = 0; i < 75; i++) {
      const c = await request(creator, key + '/checks', owner)
      if (c.state === 'pass') return c
      assert.notEqual(c.state, 'failed', JSON.stringify(c.history).slice(0, 400))
      await wait(550)
    }
    throw Error('Trial did not finish')
  }
  await checks()
  let revision = initial
  const change = async (action, extra = {}, status = 200) => {
    const staff = ['reject', 'approve'].includes(action)
    const result = await request(
      staff ? admin : creator,
      (staff ? review : game) + '/decision',
      staff ? reviewer : owner,
      { snapshot, revision, action, ...extra },
      status,
    )
    if (status === 200) revision = result.revision
  }
  const metadata = {
    cover: 'cover.png',
    trailer: '',
    description: '作者原文',
    notes: '新关卡',
    rating: '12+',
    labels: ['flashes', 'fear'],
    translations: { ja: { description: '空の冒険', notes: '新しいステージ' } },
  }
  await change('metadata', { metadata: { ...metadata, labels: ['unknown'] } }, 400)
  await change('metadata', { metadata })

  db = new pg.Client({ connectionString: app.pg.url })
  await db.connect()
  const lab = () => request(creator, path + '/lab', owner)
  const invite = (payload, status = 200) => request(creator, path + '/playtests', owner, payload, status)
  const create = { action: 'create', hours: 1 }
  assert.equal((await lab()).mib, 32)
  await request(creator, path + '/lab', other, undefined, 403)
  await invite(create, 409)
  await request(creator, 'creator/terms', owner, { version: 'old', accepted: true }, 409)
  await request(creator, 'creator/terms', owner, { version: 'lab-v1', accepted: true })
  await race(() => invite(create, 0))
  const first = (await lab()).links
  assert.equal(first.length, 1)
  await invite({ action: 'revoke', hash: first[0].hash })
  const { url, token, hash } = await invite(create)
  assert.equal(new URL(url).origin, player)
  const legacy = await fetch(creator + '/?playtest=' + token, { redirect: 'manual' })
  assert.equal(legacy.headers.get('location'), url)
  await request(creator, 'creator/playtest/info/' + token, {}, undefined, 401)
  const info = await request(player, 'channels/playtest/info/' + token)
  assert.equal(info.version.snapshot, snapshot)
  assert.equal((await fetch(info.url + 'index.html')).status, 200)
  const feedback = 'channels/playtest/feedback/' + token
  const entry = { ticket: randomUUID(), note: '可以增加提示' }
  const t0 = performance.now()
  const retry = await Promise.all(
    Array.from({ length: 8 }, () => request(player, feedback, {}, entry, 0)),
  )
  assert.ok(retry.includes(200) && retry.every((x) => [200, 503].includes(x)))
  assert.equal((await lab()).notes.length, 1)
  const feedbackMs = Math.round(performance.now() - t0)
  console.log('PASS P41 invitation + feedback races', retry, feedbackMs)
  browser = await chromium.launch()
  const context = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 320, height: 568 },
  })
  for (const [url, user] of [
    [creator, owner],
    [player, a],
  ]) {
    const [name, value] = user.cookie.split('=')
    await context.addCookies([{ name, value, url, httpOnly: true }])
  }
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const shot = async (name) => {
    await page.waitForTimeout(160)
    await page.screenshot({ path: out + '/' + name + '.png' })
    assert.ok(
      await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll('dialog[open],.social-body,#panel,.cp-options'),
        ].every((el) => el.scrollWidth <= el.clientWidth + 2),
      ),
      name,
    )
  }

  secondBrowser = await chromium.launch()
  const friend = await secondBrowser.newPage({
    viewport: { width: 412, height: 830 },
    hasTouch: true,
    isMobile: true,
  })
  friend.setDefaultTimeout(10000)
  friend.on('pageerror', (e) => errors.push(e.message))
  const footprint = async () =>
    (
      await db.query(
        `SELECT (SELECT COUNT(*)::int FROM runs WHERE game=$1) plays,
      (SELECT COUNT(*)::int FROM saves WHERE game=$1) saves,
      (SELECT COUNT(*)::int FROM sdk_bests WHERE snapshot=$2) scores,
      (SELECT COUNT(*)::int FROM sdk_periods WHERE snapshot=$2) periods,
      (SELECT COUNT(*)::int FROM game_counts WHERE game=$1) counts,
      (SELECT COUNT(*)::int FROM directory_cards WHERE id=$1) catalog,
      (SELECT COUNT(*)::int FROM feed_assignment) experiments,
      (SELECT COUNT(*)::int FROM discovery_samples) search`,
        [id, snapshot],
      )
    ).rows[0]
  const initialCounts = await footprint()
  await Promise.all(
    [page, friend].map(async (client) => {
      await client.goto(url)
      await client.locator('.lab-start').tap()
    }),
  )
  await friend.locator('#actions button:not([disabled])').tap()
  await friend.locator('.stage .touch').tap()
  await page.locator('#actions button:not([disabled])').tap()
  await page.locator('.stage .touch').tap()
  await shot('playtest')
  await page.setViewportSize({ width: 844, height: 390 })
  await shot('playtest-landscape')
  await page.locator('#close').tap()
  await page.setViewportSize({ width: 320, height: 568 })
  await page.locator('.lab-invite textarea').fill('开场感觉非常流畅')
  await shot('invite')
  await page.locator('.lab-send').tap()
  await page.getByText('反馈已送达').waitFor()
  await friend.locator('#close').tap()
  await friend.locator('.lab-invite textarea').fill('第二台设备已试玩')
  await friend.locator('.lab-send').tap()
  await friend.getByText('反馈已送达').waitFor()
  await secondBrowser.close()
  secondBrowser = null
  assert.equal((await lab()).notes.length, 3)
  assert.deepEqual(await footprint(), initialCounts)
  assert.equal((await db.query('SELECT count(*)::int n FROM runs WHERE game=$1', [id])).rows[0].n, 0)
  await invite({ action: 'revoke', hash })
  await request(player, 'channels/playtest/info/' + token, {}, undefined, 404)
  await request(player, feedback, {}, entry, 404)
  assert.equal((await fetch(info.url + 'index.html')).status, 404)
  const temporary = await invite(create)
  await db.query("UPDATE creator_playtests SET expires=now()-interval '1 minute' WHERE code_hash=$1", [
    temporary.hash,
  ])
  await request(player, 'channels/playtest/info/' + temporary.token, {}, undefined, 404)
  await page.goto(creator)
  await page.locator('.lab-open').first().tap()
  await page.getByText('开场感觉非常流畅').first().waitFor()
  await shot('lab')
  await page.getByText('语言检查', { exact: false }).tap()
  await page.getByText(/缺少 resume.*占位符有差异 points/).scrollIntoViewIfNeeded()
  await shot('languages')
  console.log('PASS P41 320 + 844 preview, revoked assets, no official run')
  const encodeVideo = async (tall) =>
    Buffer.from(
      await page.evaluate(async (vertical) => {
        const canvas = document.createElement('canvas')
        canvas.width = vertical ? 90 : 160
        canvas.height = vertical ? 160 : 90
        const ctx = canvas.getContext('2d'),
          stream = canvas.captureStream(15),
          rec = new MediaRecorder(stream, { mimeType: 'video/webm' })
        const fragments = []
        rec.ondataavailable = (e) => fragments.push(e.data)
        const done = new Promise((resolve) => (rec.onstop = resolve))
        rec.start()
        for (let i = 0; i < 9; i++) {
          ctx.fillStyle = '#154773'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          ctx.fillStyle = '#f8da75'
          ctx.fillRect(12 + i * 6, 30 + i * 4, 15, 15)
          await new Promise((ok) => setTimeout(ok, 45))
        }
        rec.stop()
        await done
        stream.getTracks().forEach((t) => t.stop())
        return Array.from(new Uint8Array(await new Blob(fragments).arrayBuffer()))
      }, tall),
    )
  const video = await encodeVideo(false),
    tall = await encodeVideo(true)
  const sendVideo = async (body = video, prior = '', expect = 200, slot = 'wide') => {
    const response = await fetch(
      creator + '/api/v1/' + path + '/video?slot=' + slot + '&previous=' + prior,
      {
        method: 'POST',
        headers: { ...owner, origin: creator, 'content-type': 'video/webm' },
        body,
      },
    )
    const result = await response.text()
    if (!expect) return response.status
    assert.equal(response.status, expect, result.slice(0, 140))
    return JSON.parse(result)
  }
  await sendVideo(Buffer.alloc(64), '', 422)
  const { clip } = await sendVideo()
  const portrait = await sendVideo(tall, '', 200, 'tall')
  const media = (clip) => player + '/api/v1/channels/video/file/' + clip
  const visible = () => request(player, 'channels/video/list/' + id)
  assert.equal((await fetch(media(clip))).status, 404)
  await change('community')
  await change('submit')
  await change('approve')
  assert.equal((await lab()).mib, 64)
  assert.deepEqual(await visible(), [])
  await race(() => request(admin, 'admin/review/video/' + clip, reviewer, { accept: true, note: '' }, 0))
  assert.equal((await visible())[0].clip, clip)
  assert.deepEqual(Buffer.from(await (await fetch(media(clip))).arrayBuffer()), video)
  await request(admin, 'admin/review/video/' + portrait.clip, reviewer, { accept: true, note: '' })
  assert.equal((await visible()).length, 2)
  await page.goto(player + '/p/' + id)
  await page.getByRole('button', { name: '游戏预告片' }).tap()
  await page.waitForFunction(() => document.querySelector('dialog video')?.readyState >= 2)
  assert.equal(await page.locator('dialog video').evaluate((v) => v.videoWidth), 90)
  await shot('trailer')
  await page.locator('dialog button').tap()
  await page.setViewportSize({ width: 844, height: 390 })
  await page.getByRole('button', { name: '游戏预告片' }).tap()
  await page.waitForFunction(() => document.querySelector('dialog video')?.readyState >= 2)
  assert.equal(await page.locator('dialog video').evaluate((v) => v.videoWidth), 160)
  await shot('trailer-landscape')
  await request(creator, path + '/remove-video', owner, { clip: portrait.clip })
  await race(() => sendVideo(video, clip, 0))
  assert.equal((await fetch(media(clip))).status, 404)
  const replacement = (await lab()).clips[0]
  assert.equal(replacement.status, 'pending')
  await request(creator, path + '/remove-video', owner, { clip: replacement.clip })
  assert.equal((await lab()).clips.length, 0)
  console.log('PASS P46 media review, replacement race, playback, quota')
  const social = 'player/social/'
  const title = '测试作品 ' + id
  const search = (user, searchId = randomUUID(), q = title) =>
    request(
      player,
      social +
        'discover?channel=recommended&lang=zh-CN&q=' +
        encodeURIComponent(q) +
        '&searchId=' +
        searchId,
      user,
    )
  const trends = () => request(player, social + 'trending?lang=zh-CN', a)
  const key = randomUUID(),
    third = await login(player, 'third')
  await Promise.all([search(a, key), search(a, key), search(b)])
  assert.equal((await trends()).length, 0)
  assert.equal((await search(third)).items[0].id, id)
  assert.equal((await trends())[0].id, id)
  await search(a, randomUUID(), 'nobody-000000')
  await Promise.all([1, 2].map(() => request(player, social + 'search-click', a, { id: key })))
  const board = 'admin/review/insights'
  const rating = { rating: 88, reason: '体验顺畅', previous: '0' }
  await request(admin, board + '/' + id, reviewer, rating, 403)
  await race(() => request(admin, board + '/' + id, operator, rating, 0))
  const started = performance.now()
  await Promise.all(
    Array.from({ length: 12 }, async (_, i) => {
      const feed = await request(player, 'player/feed?limit=24&head=1', [a, b, third][i % 3])
      assert.ok(feed.ids.includes(id))
    }),
  )
  const feedMs = Math.round(performance.now() - started)
  // Count statement attempts (including no-op INSERTs) only in this disposable cluster.
  await db.query(`CREATE TABLE feed_probe (n int);
    CREATE FUNCTION observe_feed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN INSERT INTO feed_probe VALUES(1); RETURN NULL; END $$;
    CREATE TRIGGER count_assignments AFTER INSERT ON feed_assignment FOR EACH STATEMENT EXECUTE FUNCTION observe_feed()`)
  const repeat = async (head) => {
    await db.query('TRUNCATE feed_probe')
    const batch = await Promise.all(
      Array.from({ length: 12 }, () => request(player, 'player/feed?limit=24&head=' + head, a)),
    )
    assert.ok(batch.every((feed) => feed.ids.includes(id)))
    return (await db.query('SELECT count(*)::int n FROM feed_probe')).rows[0].n
  }
  const statements = { page: await repeat(0), head: await repeat(1) }
  assert.equal(statements.page, 12)
  assert.ok(statements.head >= 1 && statements.head <= 12)
  console.log('Assignment SQL attempts', statements)
  const panel = () => request(admin, board, analyst)
  const before = await panel()
  assert.equal(before.edits[0].rating, 88)
  assert.deepEqual(before.search, [{ lang: 'zh-CN', total: 4, opened: 1, empty: 1 }])
  assert.deepEqual(before.experiment, [])
  const assignments = (await db.query('SELECT * FROM feed_assignment')).rows
  assert.equal(assignments.length, 3)
  for (const row of assignments) assert.equal(row.variant, /^[89a-f]/.test(row.owner) ? 'B' : 'A')
  await db.query("UPDATE feed_assignment SET created=now()-interval '31 minutes'")
  await db.query(
    `INSERT INTO runs(id,game,snapshot,owner,started)
  SELECT $1,g.id,g.live,f.owner,f.created+interval '15 minutes' FROM feed_assignment f
  JOIN games g ON g.id=f.first_game WHERE f.owner=$2`,
    [randomUUID(), a['x-player']],
  )
  const results = await panel()
  assert.equal(
    results.experiment.reduce((v, t) => v + t.started, 0),
    1,
  )
  assert.equal(
    results.experiment.reduce((v, t) => v + t.players, 0),
    3,
  )
  await request(admin, board + '/' + id, operator, {
    ...rating,
    rating: null,
    previous: before.edits[0].revision,
  })
  assert.equal((await panel()).edits[0].rating, null)
  assert.equal(instances.has('node-1') && instances.has('node-2'), true)
  const newer = await upload(id, '测试作品 v2')
  await checks(game + '/' + newer.snapshot)
  let nextRevision = newer.revision
  for (const action of ['metadata', 'community', 'submit', 'approve']) {
    const staff = action === 'approve'
    const r = await request(
      staff ? admin : creator,
      (staff ? review : game) + '/decision',
      staff ? reviewer : owner,
      {
        snapshot: newer.snapshot,
        action,
        revision: nextRevision,
        ...(action === 'metadata' ? { metadata } : {}),
      },
    )
    nextRevision = r.revision
  }
  const impact = await lab()
  assert.equal(impact.live, 2)
  assert.equal(impact.canRollback, true)
  assert.equal((await request(creator, game, owner)).live, newer.snapshot)
  await request(admin, review + '/decision', reviewer, {
    action: 'rollback',
    revision: nextRevision,
    snapshot,
  })
  const rolled = await request(creator, game, owner)
  assert.equal(rolled.live, snapshot)
  assert.equal(rolled.channels.community, newer.snapshot)
  assert.deepEqual(errors, [])
  await writeFile(
    out + '/results.json',
    JSON.stringify(
      {
        instances: [...instances].filter(Boolean),
        retry,
        initialCounts,
        feedbackMs,
        feedMs,
        statements,
        videoBytes: video.length,
        search: results.search,
        experiment: results.experiment,
        errors,
      },
      null,
      2,
    ),
  )
  console.log('PASS P47 concurrent feed, sampling, trends, quality recovery', feedMs)
} finally {
  await secondBrowser?.close()
  await browser?.close()
  await db?.end()
  await app?.stop()
  await rm(root, { recursive: true, force: true, maxRetries: 4 })
}
