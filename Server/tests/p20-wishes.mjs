import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import pg from 'pg'

export async function verifyWishes({
  app,
  browser,
  player,
  admin,
  creator,
  a,
  b,
  key,
  send,
  p19 = false,
}) {
  const path = '/api/v1/player/wishes',
    ops = '/api/v1/admin/operations/wishes'
  const auth = { authorization: 'Bearer ' + key }
  const user = (u) => (u ? { cookie: u.cookie, 'x-player': u.id } : {})
  const read = (u, view = 'latest', status = 200) =>
    send(player, path + '?view=' + view, user(u), undefined, status)
  const write = (u, body, status = 200) => send(player, path, user(u), body, status)
  const staff = (view) => send(admin, ops + '?view=' + view, auth)
  const moderate = (item, action, feedback = '', status = 200, complaint) =>
    send(
      admin,
      ops + '/' + item.id,
      auth,
      { revision: item.revision, action, feedback, complaint },
      status,
    )
  const batch = (n, op) => Promise.all(Array.from({ length: n }, op))
  const post = {
    nonce: randomUUID(),
    title: '登录',
    detail: '一只小猫和一台节奏机，一起为夜空点亮星星。',
  }
  await send(admin, ops, {}, undefined, 401)
  await read(null, 'mine', 401)
  await write(null, post, 401)
  await write(a, { ...post, title: ' ' }, 400)
  await read(a, 'review', 400)
  const duplicates = await batch(8, () => write(a, post))
  const { id } = duplicates[0]
  assert.equal(new Set(duplicates.map((r) => r.id)).size, 1)
  await write(a, { ...post, detail: '冲突文本' }, 409)
  assert.equal((await read(null)).items.length, 0)
  assert.equal((await read(b, 'mine')).items.length, 0)
  assert.equal((await read(a, 'mine')).items[0].state, 'pending')
  const {
    items: [pending],
  } = await staff('review')
  const vote = (u, on, status = 200) => send(player, path + '/' + id + '/vote', user(u), { on }, status)
  await vote(b, true, 404)
  const approvals = await batch(8, () => moderate(pending, 'published', '', 0))
  assert.equal(approvals.filter((s) => s === 200).length, 1)
  assert.equal(approvals.filter((s) => s === 409).length, 7)
  const {
    items: [published],
  } = await read(null)
  assert.equal(published.state, 'published')
  assert.equal(published.title, post.title)
  assert.ok(!('owner' in published || 'email' in published || 'complaint' in published))
  await vote(null, true, 401)
  await vote(b, 'true', 400)
  await batch(16, () => vote(b, true))
  assert.equal((await read(null)).items[0].votes, 1)
  assert.equal((await read(b, 'voted')).items.length, 1)
  await batch(16, () => vote(b, false))
  assert.equal((await read(null)).items[0].votes, 0)
  await Promise.all([vote(b, true), vote(a, true)])
  assert.equal((await read(null)).items[0].votes, 2)
  const block = '/api/v1/player/social/players/' + a.id + '/block'
  await send(player, block, user(b), { on: true })
  assert.equal((await read(b)).items.length, 0)
  await vote(b, true, 404)
  await send(player, block, user(b), { on: false })
  await moderate(published, 'planned', '', 400)
  await moderate(published, 'planned', '已加入下次更新计划')
  const planned = (await read(b, 'planned')).items[0]
  assert.equal(planned.feedback, '已加入下次更新计划')
  const flag = (u, status = 200) =>
    send(player, path + '/' + id + '/report', user(u), { reason: '需要核对内容' }, status)
  await flag(a, 400)
  await batch(8, () => flag(b))
  const reports = await staff('reports')
  assert.equal(reports.items.length, 1)
  const report = reports.items[0]
  assert.equal(report.complaint.reason, '需要核对内容')
  assert.ok(!JSON.stringify(await read(a)).includes('需要核对内容'))
  await moderate(report, 'dismiss', '已核实内容', 200, report.complaint.id)
  await moderate(report, 'hidden', '重复处理', 409)
  assert.equal((await staff('reports')).items.length, 0)
  assert.equal((await read(null)).items[0].feedback, planned.feedback)
  await moderate((await read(a)).items[0], 'delivered', '节奏关卡已上线')
  const next = await write(a, { ...post, title: '隐藏测试', nonce: randomUUID() })
  await moderate((await staff('review')).items[0], 'published')
  await send(player, path + '/' + next.id + '/report', user(b), { reason: '第二条举报' })
  await moderate((await staff('reports')).items[0], 'hidden', '审核后隐藏')
  assert.ok(!(await read(null)).items.some((r) => r.id === next.id))
  assert.ok((await read(a, 'mine')).items.some((r) => r.id === next.id && r.state === 'hidden'))
  await write(a, { ...post, nonce: randomUUID(), title: '需要补充说明的游戏建议' })
  await moderate((await staff('review')).items[0], 'rejected', '请补充玩法')
  assert.ok(
    (await read(a, 'mine')).items.some((r) => r.state === 'rejected' && r.feedback === '请补充玩法'),
  )
  const db = new pg.Client({ connectionString: app.pg.url })
  await db.connect()
  try {
    const totals = (
      await db.query(
        'SELECT (SELECT count(*) FROM wish_votes)::int votes,(SELECT sum(amount) FROM wish_counts)::int amounts,(SELECT count(*) FROM wish_reports WHERE resolved IS NOT NULL)::int handled',
      )
    ).rows[0]
    assert.deepEqual(totals, { votes: 2, amounts: 2, handled: 2 })
    const audit = await db.query('SELECT action FROM wish_decisions WHERE wish=$1 ORDER BY revision', [
      id,
    ])
    assert.deepEqual(
      audit.rows.map((row) => row.action),
      ['published', 'planned', 'dismiss', 'delivered'],
    )
  } finally {
    await db.end()
  }
  console.log(
    'PASS P20 private drafts, role separation, retries, 16 parallel votes and removals, blocks, complaints, feedback, audit',
  )
  await views({ browser, player, admin, creator, a, b, key, p19 })
  const data = await send(player, path + '?view=latest', {})
  assert.ok(data.items.some((r) => r.state === 'planned' && r.feedback === '游戏已进入原型制作阶段'))
  for (let i = 0; i < 12; i++) {
    const value = await write(a, { ...post, nonce: randomUUID(), title: '翻页 ' + i })
    const item = (await staff('review')).items.find((r) => r.id === value.id)
    await moderate(item, 'published')
  }
  const head = await read(null)
  assert.equal(head.items.length, 12)
  const more = await send(player, path + '?cursor=' + head.cursor)
  assert.equal(new Set([...head.items, ...more.items].map((r) => r.id)).size, 14)
  await send(player, path + '?cursor=9999999999999999999', {}, undefined, 400)
  console.log('PASS P20 stable pagination and invalid cursor')
}
async function views({ browser, player, admin, creator, a, b, key, p19 }) {
  const out = process.argv.includes('--p27')
    ? 'test-results/p27/wishes'
    : p19
      ? 'test-results/p19/wishes'
      : 'test-results/p20/wishes'
  await mkdir(out, { recursive: true })
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
  })
  const errors = []
  async function login(u) {
    const [name, value] = u.cookie.split('=')
    await ctx.addCookies([{ url: player, name, value, httpOnly: true, sameSite: 'Strict' }])
  }
  await login(a)
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  const snap = async (name) => {
    await page.waitForTimeout(250)
    await page.screenshot({ path: out + '/' + name + '.png' })
    const overflow = await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          '#admin-nav,dialog[open],.wishes,.cp-tabs,.cp-filter,.wish-form,.bar-inner,.wish-admin',
        ),
      ]
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
    )
    assert.deepEqual(overflow, [], name + ' ' + JSON.stringify(overflow))
  }
  const btn = (label) => page.getByRole('button', { name: label, exact: true }).first()
  const open = async () => {
    await page.click('#discover')
    await page.click('#wishes')
    await page.locator('.wish-card').first().waitFor()
  }
  try {
    await page.goto(player + '/?lang=xx')
    await open()
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN')
    await btn('写愿望').click()
    const wishTitle = '星光邮局'
    await page.fill('.wish-form input', wishTitle)
    await page.fill('.wish-form textarea', '在星球之间送信，用节拍点亮沿途的路灯。')
    await snap('compose')
    await btn('提交审核').click()
    await page.locator('.wish-card').filter({ hasText: wishTitle }).waitFor()
    await page.goto(admin)
    await page.evaluate((x) => sessionStorage.setItem('flipplay.operator', x), key)
    await page.reload()
    await page.click('[data-view="wishes"]')
    const entry = page.locator('.wish-admin article').filter({ hasText: wishTitle })
    await entry.waitFor()
    await snap('review')
    await entry.locator('[data-action=published]').click()
    await entry.waitFor({ state: 'hidden' })
    await page.click('[data-queue=public]')
    await entry.locator('textarea').fill('游戏已进入原型制作阶段')
    await entry.locator('[data-action=planned]').click()
    await entry.getByText('反馈 · 游戏已进入原型制作阶段').waitFor()
    await login(b)
    await page.goto(player)
    await open()
    await page.locator('.wish-vote').first().click()
    await page.locator('.wish-vote[aria-pressed=true]').first().waitFor()
    await snap('board')
    await page.locator('.cp-back').click()
    await page.click('.cp-actions-top .language-choice')
    await page.waitForFunction(() => document.documentElement.lang === 'en')
    await page.setViewportSize({ width: 320, height: 568 })
    await snap('home-en')
    await page.click('#discover')
    await page.waitForSelector('.cp-game')
    await snap('discover-en')
    await page.click('#wishes')
    await page.locator('.wish-card').first().waitFor()
    await btn('New wish').waitFor()
    assert.ok(await page.getByText('登录', { exact: true }).isVisible(), 'Do not translate user content')
    await snap('board-en')
    await page.setViewportSize({ width: 844, height: 390 })
    await snap('landscape')
    await page.goto(player + '/playback.html')
    await page.getByRole('heading', { name: 'Offline' }).waitFor()
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto(creator + '/?lang=en')
    await btn('Send code').waitFor()
    await snap('creator-en')
    await page.goto(admin + '/?lang=en')
    await page.click('[data-view=wishes]')
    await btn('Pending').waitFor()
    await snap('admin-en')
    await page.goto(player)
    await page.click('#discover')
    await page.click('.cp-actions-top .language-choice')
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN')
    assert.deepEqual(errors, [])
    console.log(
      'PASS P20 browser submit, review, feedback, English, fallback, persistence and mobile views',
    )
  } catch (e) {
    console.log(page.url(), (await page.locator('body').innerText()).slice(0, 350), errors)
    await page.screenshot({ path: out + '/failure.png' })
    throw e
  } finally {
    await ctx.close()
  }
}
