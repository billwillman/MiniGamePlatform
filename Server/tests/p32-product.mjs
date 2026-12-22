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

const root = await mkdtemp(join(tmpdir(), 'flipplay-product-'))
const out = 'test-results/p39/product'
const instances = new Set()
let app, browser, db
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
  app = await cluster({ root, p27: true, p39: true, port: 5980, pgPort: 15980, constrained: false })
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
  const source = unzipSync(await readFile('Server/dist-p39/samples/canvas-2d.zip'))
  const id = 'orbit-product',
    game = 'creator/games/' + id,
    review = 'admin/review/' + id
  const upload = async (key) => {
    const manifest = {
      ...JSON.parse(Buffer.from(source['game.json']).toString()),
      id: key,
      title: '测试作品 ' + key,
      locales: { en: { title: 'Orbit demo', hint: 'Try this' } },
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
  const trial = await checks()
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
  await change('community')
  await change('submit')
  const reject = () =>
    change('reject', { reason: '确认操作和画面', issues: ['确认横屏', '复核闪光提示'] })
  await reject()
  const read = async () => (await request(creator, path + '/rounds', owner)).rounds
  const reply = (round, extra, status) =>
    request(
      creator,
      path + '/rounds',
      owner,
      { revision: round.revision, stamp: round.stamp, ...extra },
      status,
    )
  await request(creator, path + '/rounds', other, undefined, 403)
  await request(admin, review + '/' + snapshot + '/rounds', analyst, {}, 403)
  const first = (await read())[0]
  await race(() => reply(first, { action: 'reply', item: 0, text: '已验证横屏' }, 0))
  await change('submit', {}, 409)
  await reply((await read())[0], { action: 'reply', item: 1, text: '已核对画面' })
  await change('submit', {}, 409)
  await wait(Math.max(0, 3150 - (Date.now() - Date.parse(trial.queued))))
  await request(creator, path + '/retest', owner, { generation: trial.generation })
  assert.equal((await checks()).generation, trial.generation + 1)
  await change('submit')
  await reject()
  await reply((await read())[0], { action: 'appeal', text: '前一轮已验证，请复核' })
  await change('submit', {}, 409)
  const appeal = (await read())[0]
  assert.equal(
    (await request(admin, 'admin/games', reviewer)).find((p) => p.id === id).channels.appeal,
    snapshot,
  )
  await race(() =>
    request(
      admin,
      review + '/' + snapshot + '/rounds',
      reviewer,
      { allow: true, text: '复核属实', stamp: appeal.stamp, revision: appeal.revision },
      0,
    ),
  )
  await change('submit')
  await change('approve')
  assert.deepEqual(
    (await read()).map((x) => x.state),
    ['approved', 'returned'],
  )
  console.log('PASS P35 replies, fresh retest, two rounds, appeal, role and stamp conflicts')
  const next = 'second-product'
  const two = await upload(next)
  await checks('creator/games/' + next + '/' + two.snapshot)
  const secondCommunity = await request(creator, 'creator/games/' + next + '/decision', owner, {
    action: 'community',
    ...two,
  })
  const pending = await request(creator, 'creator/games/' + next + '/decision', owner, {
    action: 'submit',
    snapshot: two.snapshot,
    revision: secondCommunity.revision,
  })
  await request(admin, 'admin/review/' + next + '/decision', reviewer, {
    action: 'approve',
    snapshot: two.snapshot,
    revision: pending.revision,
  })
  await race(() => request(creator, game + '/rank', owner, { rank: 42, previous: 0 }, 0))
  const index = await request(creator, 'creator/games?sort=rank', owner)
  assert.equal(index.games[0].id, id)
  const social = 'player/social/'
  await request(player, social + 'players/' + creatorId + '/follow', a, { on: true })
  await request(player, social + 'works/' + id + '/' + snapshot, a, {
    kind: 'open',
    nonce: randomUUID(),
  })
  const discover = (q, user = a) => request(player, social + 'discover?' + q, user)
  const items = (
    await discover('channel=following&played=yes&rating=12%2B&label=flashes&lang=ja&q=Orbit+demo')
  ).items
  assert.equal(items.length, 1)
  assert.equal(items[0].title, 'Orbit demo')
  assert.equal((await discover('channel=community&played=yes', b)).items.length, 0)
  assert.equal((await discover('channel=community&exclude=fear')).items.length, 0)
  assert.equal((await discover('channel=community&sort=rank&owner=' + creatorId)).items[0].id, id)
  assert.equal((await discover('channel=community&sort=new')).items[0].id, next)
  await Promise.all(
    Array.from({ length: 12 }, async (_, i) => {
      const data = await discover('channel=community&played=yes&rating=12%2B', i % 2 ? a : b)
      assert.deepEqual(
        data.items.map((x) => x.id),
        i % 2 ? [id] : [],
      )
    }),
  )
  console.log('PASS P32 authenticated played filter, author order, labels, localization fallback')
  db = new pg.Client({ connectionString: app.pg.url })
  await db.connect()
  // Synthetic trial times in this disposable cluster isolate the ordering term.
  const order = async (fast) => {
    await db.query(
      "UPDATE studio_reports SET report=jsonb_set(report,'{interactiveMs}',to_jsonb(CASE WHEN snapshot=$1 THEN 100 ELSE 6000 END)) WHERE snapshot=ANY($2::text[])",
      [fast, [snapshot, two.snapshot]],
    )
    const feed = await request(player, 'player/feed?limit=24&head=1', a)
    const ids = feed.ids.filter((x) => [id, next].includes(x))
    assert.deepEqual(ids, fast === snapshot ? [id, next] : [next, id])
    assert.equal(feed.reasons[ids[0]], '关注的作者')
  }
  await order(two.snapshot)
  await order(snapshot)
  await request(player, 'player/preferences/mute', a, { game: next, on: true })
  assert.ok(!(await request(player, 'player/feed?limit=24&head=1', a)).ids.includes(next))
  assert.ok((await request(player, 'player/feed?limit=24&head=1', b)).ids.includes(next))
  console.log('PASS P36 trial ordering, following, muted game isolation')
  const play = async (who) => {
    const { id: run } = await request(player, 'player/games/' + id + '/runs', who, { snapshot })
    const requestLevel = () =>
      request(player, 'player/platform/' + id, who, {
        snapshot,
        run,
        request: { kind: 'level', level: 'coast', passed: false, durationMs: 1200 },
      })
    await Promise.all(Array.from({ length: 4 }, requestLevel))
    return run
  }
  const [runA, runB] = await Promise.all([play(a), play(b)])
  const insights = () => request(creator, path + '/insights', owner)
  const current = await insights()
  assert.equal(current.levels[0].attempts, 2)
  assert.equal(current.cohorts[0].day, 0)
  // Shift the two test cohorts back. Never shorten the production windows.
  await db.query("UPDATE return_cohorts SET began=now()-interval '8 days' WHERE run=ANY($1::text[])", [
    [runA, runB],
  ])
  await db.query(
    "INSERT INTO runs(id,game,snapshot,owner,started) VALUES ($1,$2,$3,$4,now()-interval '6 days')",
    [randomUUID(), id, snapshot, a['x-player']],
  )
  const result = await insights()
  const cohort = result.cohorts.find((c) => c.level === 'coast')
  assert.deepEqual(cohort, { level: 'coast', players: 2, day: 2, week: 2, dayLost: 2, weekLost: 1 })
  const analysis = await request(admin, ops + 'social/retention?game=' + id, analyst)
  assert.deepEqual(analysis.cohorts, result.cohorts)
  assert.equal(instances.has('node-1') && instances.has('node-2'), true)
  console.log(
    'PASS P36 immature accounts excluded, level replay deduplication, observed 24h/7d cohorts',
    cohort,
  )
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
  await page.goto(creator)
  await page.getByRole('button', { name: '查看资料' }).first().click()
  await page.locator('.content-labels').waitFor()
  assert.equal(await page.locator('.content-labels input:checked').count(), 2)
  await page.locator('.content-labels').scrollIntoViewIfNeeded()
  await shot('labels')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '整改记录' }).click()
  await page.locator('.round-item').first().waitFor()
  await shot('rounds')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '数据与愿望' }).first().click()
  await page.locator('.stat-card').waitFor()
  await shot('retention')
  await page.goto(player + '/?lang=ja-JP')
  assert.equal(await page.locator('html').getAttribute('lang'), 'ja')
  await page.click('#discover')
  await page.getByRole('button', { name: '投稿作品', exact: true }).click()
  await page.click('.cp-options summary')
  await page.selectOption('select[aria-label="年齢区分"]', '12+')
  await page.locator('.cp-marks').filter({ hasText: '点滅' }).first().waitFor()
  await shot('discovery-ja')
  await page.locator('.cp-options summary').click()
  await page.locator('.cp-game').first().scrollIntoViewIfNeeded()
  await shot('results-ja')
  await page.setViewportSize({ width: 844, height: 390 })
  await page.locator('.cp-game').first().scrollIntoViewIfNeeded()
  await shot('discovery-landscape')
  await page.goto(player + '/p/' + id + '?lang=ja')
  await page.locator('#intro').filter({ hasText: '空の冒険' }).waitFor()
  await shot('community-ja')
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto(admin)
  await page.evaluate(
    (token) => sessionStorage.setItem('flipplay.operator', token),
    reviewer.authorization.slice(7),
  )
  await page.reload()
  await page.fill('#query', id)
  await page.getByRole('button', { name: '管理', exact: true }).first().click()
  await page.getByText('复核属实').first().waitFor()
  await page.getByText('复核属实').first().scrollIntoViewIfNeeded()
  await shot('review')
  assert.deepEqual(errors, [])
  await writeFile(
    out + '/results.json',
    JSON.stringify({ instances: [...instances].filter(Boolean), rounds: 2, cohort, errors }, null, 2),
  )
  console.log('PASS P33 Chromium touch 320x568 / 844x390, Japanese discovery and package text')
} finally {
  await browser?.close()
  await db?.end()
  await app?.stop()
  await rm(root, { recursive: true, force: true, maxRetries: 4 })
}
