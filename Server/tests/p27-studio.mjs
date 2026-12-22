import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { unzipSync, zipSync } from 'fflate'
import pg from 'pg'

export async function verifyStudio({ app, root, send, browser, owner, other, a, b, headers, id }) {
  const [player, admin, , creator] = app.origins
  const where = 'test-results/p27/studio'
  await mkdir(where, { recursive: true })
  const auth = (u) => ({ cookie: u.cookie, 'x-player': u.id })
  const role = async (name) => ({
    authorization: 'Bearer ' + (await readFile(join(root, name + '.key'), 'utf8')).trim(),
  })
  const review = await role('reviewer'),
    mod = await role('moderator'),
    analyst = await role('analyst')
  const adminPath = '/api/v1/admin'
  const staff = (path, who, data, status) => send(admin, adminPath + path, who, data, status)
  const c = (path, data, status, u = owner) =>
    send(creator, '/api/v1/creator/games/' + id + path, auth(u), data, status)
  const wish = (path, data, status, u = a) =>
    send(player, '/api/v1/player/wishes' + path, auth(u), data, status)
  const original = await c('')
  const live = original.channels.community
  const link = '/' + live + '/link'
  await c('/' + live + '/insights', undefined, 403, other)
  await c('/' + live + '/checks', undefined, 403, other)
  assert.equal((await staff('/staff', review)).role, 'reviewer')
  await staff('/audit', analyst, undefined, 403)
  await staff('/review/' + id + '/decision', mod, {}, 403)
  await staff('/operations/pins/' + id, analyst, { on: true }, 403)
  await staff('/operations/analysis', analyst)
  await staff('/operations/creators', analyst, undefined, 403)
  await staff('/operations/wishes/1', review, {}, 403)
  const published = await wish('', {
    title: '给星星来首歌',
    detail: '希望有节奏轻快的关卡',
    nonce: randomUUID(),
  })
  const wid = published.id
  const ops = '/operations/wishes'
  await staff(ops + '/' + wid, mod, { action: 'published', revision: 1, feedback: '欢迎提供作品' })
  const msg = { nonce: randomUUID(), body: '希望支持单手操作' }
  const discussion = '/' + wid + '/discussion'
  await Promise.all(Array.from({ length: 12 }, () => wish(discussion, msg, 200, b)))
  await wish(discussion, { ...msg, body: 'changed' }, 409, b)
  await Promise.all(Array.from({ length: 4 }, () => c(link, { wish: wid })))
  const result = await wish(discussion)
  assert.equal(result.comments.length, 1)
  assert.equal(result.games[0].game, id)
  const updates = async () => (await wish('/updates')).items
  const notices = await updates()
  assert.equal(notices.length, 1)
  assert.equal(notices[0].read, false)
  await wish('/updates', { id: notices[0].id }, 409, b)
  await wish('/updates', { id: notices[0].id })
  assert.equal((await updates())[0].read, true)
  await c('/' + original.live + '/link', { wish: wid }, 409)
  console.log('PASS P26 owner checks, 12 parallel comments, 4 link requests, one private notice')
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 320, height: 568 },
  })
  try {
    for (const [site, u] of [
      [creator, owner],
      [player, a],
    ]) {
      const [name, value] = u.cookie.split('=')
      await ctx.addCookies([{ name, value, url: site, httpOnly: true }])
    }
    const page = await ctx.newPage()
    page.setDefaultTimeout(10000)
    const click = (text) => page.getByRole('button', { name: text, exact: true }).first().click()
    const shot = async (name) => {
      await page.waitForTimeout(150)
      await page.screenshot({ path: where + '/' + name + '.png' })
      assert.ok(
        await page.evaluate(() =>
          [
            document.documentElement,
            ...document.querySelectorAll('dialog[open],#panel,.wish-thread'),
          ].every((el) => !el.clientWidth || el.scrollWidth <= el.clientWidth + 2),
        ),
        name,
      )
    }
    await page.goto(creator)
    await click('接入报告')
    await page.locator('.trial-report img').waitFor()
    await shot('report')
    const download = page.waitForEvent('download')
    await page.locator('.trial-report button').click()
    assert.equal((await download).suggestedFilename(), 'trial-' + live.slice(0, 12) + '.json')
    await page.keyboard.press('Escape')
    await click('数据与愿望')
    await page.locator('.insight-grid article').waitFor()
    await page.selectOption('#panel select', { index: 1 })
    await page.locator('.insight-grid article').nth(1).waitFor()
    await shot('compare')
    await page.keyboard.press('Escape')
    await click('分享社区版')
    await page.waitForFunction(() => document.querySelector('.share-code')?.naturalWidth > 100)
    await shot('qr')
    await page.goto(player)
    await page.click('#discover')
    await page.click('#wishes')
    await page
      .locator('.wish-card[data-id="' + wid + '"]')
      .getByRole('button', { name: '讨论与作品' })
      .click()
    await page.locator('.wish-thread a').waitFor()
    await page.locator('.wish-thread a').scrollIntoViewIfNeeded()
    await shot('discussion')
    await page.setViewportSize({ width: 844, height: 390 })
    await page.locator('.wish-thread').scrollIntoViewIfNeeded()
    await shot('discussion-wide')
    await page.goto(admin)
    await page.evaluate(
      (key) => sessionStorage.setItem('flipplay.operator', key),
      headers.authorization.slice(7),
    )
    await page.reload()
    await click('岗位审计')
    await page.getByText('operator · operator').waitFor()
    await shot('staff')
  } finally {
    await ctx.close()
  }
  await staff(ops + '/discussion/' + result.comments[0].id, mod, {})
  assert.equal((await wish(discussion)).comments.length, 0)
  const files = unzipSync(await readFile('Server/dist-p27/samples/canvas-2d.zip'))
  const archive = (title, extra = {}) =>
    Buffer.from(
      zipSync({
        ...files,
        'game.json': Buffer.from(
          JSON.stringify({ ...JSON.parse(Buffer.from(files['game.json']).toString()), id, title }),
        ),
        ...extra,
      }),
    )
  const upload = async (file, status = 200) => {
    const res = await fetch(creator + '/api/v1/creator/uploads', {
      method: 'POST',
      headers: { ...auth(owner), origin: creator, 'content-type': 'application/zip' },
      body: file,
    })
    const data = await res.json()
    assert.equal(res.status, status, data.error)
    return data
  }
  const until = async (snapshot, state) => {
    for (let i = 0; i < 80; i++) {
      const data = await c('/' + snapshot + '/checks')
      if (['pass', 'failed'].includes(data.state)) {
        assert.equal(data.state, state, JSON.stringify(data.history))
        return data
      }
      await wait(500)
    }
    throw Error('trial deadline')
  }
  await upload(
    archive('缺入口', { 'index.html': Buffer.from('<script src="missing.js"></script>') }),
    422,
  )
  const fail = await upload(
    archive('超时案例', {
      'index.html': Buffer.from('<script src="start.js"></script>'),
      'start.js': Buffer.from("const img = new Image();img.src='gone.png'"),
    }),
  )
  const decision = (version, action, extra = {}, status = 200) =>
    c('/decision', { action, snapshot: version.snapshot, revision: version.revision, ...extra }, status)
  await decision(fail, 'community', {}, 409)
  const times = []
  for (let group = 0; group < 4; group++) {
    await Promise.all(
      Array.from({ length: 16 }, async () => {
        const start = performance.now()
        const data = await send(player, '/api/v1/channels/community/' + id)
        assert.equal(data.snapshot, live)
        times.push(Math.round(performance.now() - start))
      }),
    )
  }
  times.sort((a, b) => a - b)
  const duringTrial = { reads: times.length, concurrency: 16, p95: times[60], max: times.at(-1) }
  console.log('PASS live reads while a broken upload is queued or running', duringTrial)
  const bad = await until(fail.snapshot, 'failed')
  assert.ok(bad.image?.length > 80)
  assert.ok(bad.history[0].report.errors.some((error) => error.includes('gone.png')))
  const publishedVersion = async () => (await send(player, '/api/v1/channels/community/' + id)).snapshot
  assert.equal(await publishedVersion(), live)
  const repeat = () => c('/' + fail.snapshot + '/retest', { generation: 1 }, 0)
  assert.deepEqual((await Promise.all([repeat(), repeat()])).sort(), [200, 409])
  const sql = new pg.Client({ connectionString: app.pg.url })
  await sql.connect()
  try {
    const stale = await sql.query(
      "UPDATE studio_trials SET state='pass' WHERE snapshot=$1 AND generation=1 AND lease=$2",
      [fail.snapshot, randomUUID()],
    )
    assert.equal(stale.rowCount, 0)
  } finally {
    await sql.end()
  }
  const fixed = await upload(
    archive('修复版', { 'teaser.webm': Buffer.from('independent review fixture') }),
  )
  assert.equal((await until(fail.snapshot, 'failed')).history.length, 2)
  const report = await until(fixed.snapshot, 'pass')
  assert.ok(report.history[0].report.interactiveMs > 0 && report.history[0].report.bytes > 0)
  const meta = await decision(fixed, 'metadata', {
    metadata: { cover: 'cover.png', description: '', notes: '', trailer: 'teaser.webm' },
  })
  const release = { ...fixed, revision: meta.revision }
  await decision(release, 'community', {}, 409)
  const media = '/review/' + id + '/' + fixed.snapshot + '/media'
  const body = { approved: false, trailer: 'teaser.webm', feedback: '修改视频' }
  await staff(media, mod, body, 403)
  await staff(media, review, body)
  await decision(release, 'community', {}, 409)
  await staff(media, review, { ...body, trailer: 'old.webm', approved: true }, 409)
  await staff(media, review, { ...body, feedback: '复核通过', approved: true })
  await decision(release, 'community')
  assert.equal((await updates()).length, 0)
  assert.equal(await publishedVersion(), fixed.snapshot)
  const audit = (await staff('/audit', headers)).items
  assert.ok(audit.some((r) => r.actor === 'local-reviewer' && r.path === media && r.status === 200))
  assert.ok(audit.some((r) => r.actor === 'local-moderator' && r.status === 403))
  await writeFile(
    where + '/results.json',
    JSON.stringify(
      {
        trial: report.history[0].report,
        failure: bad.history[0].report,
        duringTrial,
        parallelComments: 12,
        links: 4,
        notices: notices.length,
        media: true,
        audit: true,
      },
      null,
      2,
    ),
  )
  console.log(
    'PASS P23 timeout, missing files, duplicate retest, isolated failure, media gate, staff audit, old release retained',
  )
}
