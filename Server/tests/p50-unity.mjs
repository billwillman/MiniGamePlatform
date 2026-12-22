import assert from 'node:assert/strict'
import { readFile, writeFile, mkdtemp, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { unzipSync } from 'fflate'
import { chromium } from '@playwright/test'
import { gameLab } from './p50-game-lab.mjs'

const root = await mkdtemp(join(tmpdir(), 'flipplay-unity-'))
let app, browser
try {
  const services = await gameLab(root)
  app = services.app
  const { account, player, admin, creator, login, owner, ops, call } = services
  const out = 'test-results/p50/unity'
  await mkdir(out, { recursive: true })
  const reports = {}
  browser = await chromium.launch()
  for (const id of ['star-unpacked', 'star-probe']) {
    const bytes = await readFile(join(out, id + '.zip'))
    const manifest = JSON.parse(Buffer.from(unzipSync(bytes)['game.json']).toString())
    const path = '/api/v1/creator/games/' + id
    const result = await call(creator, '/api/v1/creator/uploads', owner, bytes)
    const { snapshot } = result
    let revision = result.revision,
      checks
    const until = Date.now() + 45000
    for (;;) {
      checks = await call(creator, path + '/' + snapshot + '/checks', owner)
      if (!['queued', 'running'].includes(checks.state) || Date.now() > until) break
      await delay(500)
    }
    const report = checks.history[0]?.report
    const status = checks.state
    reports[id] = { snapshot, zip: bytes.length, status, report }
    if (checks.image) await writeFile(join(out, id + '.jpg'), Buffer.from(checks.image, 'base64'))
    await writeFile(join(out, 'checks.json'), JSON.stringify(reports, null, 2))
    console.log(
      id,
      status,
      report?.readyMs,
      report?.interactiveMs,
      report?.bytes,
      report?.resumed,
      report?.errors,
    )
    if (status !== 'pass') {
      const preview = await call(creator, path + '/' + snapshot + '/preview', owner, {})
      const debug = await browser.newPage({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      })
      debug.on('pageerror', (e) => console.error(e.message.slice(0, 240)))
      debug.on('console', (m) => console.log(m.text().slice(0, 240)))
      debug.on('requestfailed', (r) => console.log(r.url().split('/').pop(), r.failure()))
      await debug.goto(creator + '/trial.html')
      await debug.evaluate((game) => window.trialStart(game), { ...manifest, url: preview.url })
      await delay(5500)
      await debug.screenshot({ path: join(out, 'debug.png') })
      throw Error('Unity trial failed')
    }
    assert.equal(report.resumed, true)
    if (id === 'star-unpacked') continue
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
    const actor = await login(player, 'satellites')
    const ctx = await browser.newContext({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 390, height: 844 },
      locale: 'zh-CN',
      deviceScaleFactor: 1,
    })
    const [name, value] = actor.cookie.split('=')
    await ctx.addCookies([{ url: player, name, value }])
    const page = await ctx.newPage()
    page.setDefaultTimeout(9500)
    page.on('pageerror', (err) => console.log('page', err.message.slice(0, 200)))
    await page.goto(player + '/g/' + id)
    await page.locator('#stage[data-state=demo]').waitFor()
    await page.getByRole('button', { name: '开始游戏' }).tap()
    await delay(650)
    const pane = page.locator('.pane:not(.standby)').first()
    for (let i = 0; i < 3; i++) {
      const box = await pane.boundingBox()
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
      await delay(380)
    }
    await pane.screenshot({ path: join(out, 'touch.png') })
    await page.setViewportSize({ width: 844, height: 390 })
    await delay(500)
    await pane.screenshot({ path: join(out, 'rotate.png') })
    const progress = await call(player, account + '/platform/' + id + '?snapshot=' + snapshot, actor)
    console.log('SDK', progress)
    assert.deepEqual(progress.unlocked, ['all-three'])
    assert.equal(progress.levels[0].clears, 1)
    await page.goto(player + '/g/' + id)
    await page.setViewportSize({ width: 320, height: 568 })
    await page.locator('#stage[data-state=demo]').waitFor()
    await page.locator('#library').tap()
    await page.screenshot({ path: join(out, 'library-320.png') })
    await page.locator('dialog[open] .platform-entry').first().tap()
    await page.getByLabel('选择榜单或成就').selectOption('taps')
    await page.getByLabel('榜单周期').selectOption('week')
    const results = page.waitForResponse(
      (r) => r.url().includes('period=week') && r.url().includes('following=1'),
    )
    await page.getByLabel('查看范围').selectOption('following')
    assert.equal((await results).status(), 200)
    await page.locator('#platform-details li.earned').waitFor()
    await page.screenshot({ path: join(out, 'board-320.png') })
    await page.setViewportSize({ width: 844, height: 390 })
    await delay(300)
    await page.screenshot({ path: join(out, 'board-844.png') })
  }
  assert.ok(reports['star-probe'].report.bytes < reports['star-unpacked'].report.bytes)
  assert.ok(
    reports['star-probe'].report.bytes < 3 * 1024 ** 2,
    'Unity sample exceeded the 3 MiB recommendation',
  )
} finally {
  await browser?.close()
  await app?.stop()
  if (root.startsWith(join(tmpdir(), 'flipplay-unity-')))
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
}
