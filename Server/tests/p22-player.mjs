import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from '@playwright/test'
import { zipSync, unzipSync } from 'fflate'
import { cluster } from '../deploy/local.mjs'

const root = await mkdtemp(join(tmpdir(), 'flipplay-p22-'))
let app, browser
const nodes = new Set()
async function send(site, path, auth = {}, input, status = 200) {
  const zip = Buffer.isBuffer(input)
  const r = await fetch(site + path, {
    headers: {
      ...auth,
      Origin: site,
      ...(input === undefined ? {} : { 'Content-Type': zip ? 'application/zip' : 'application/json' }),
    },
    method: input === undefined ? 'GET' : 'POST',
    body: zip ? input : JSON.stringify(input),
    signal: AbortSignal.timeout(15000),
  })
  nodes.add(r.headers.get('x-flipplay-instance'))
  const data = await r.json()
  assert.equal(r.status, status, path + ' ' + (data.error || ''))
  return data
}
async function login(site, user) {
  const { id, file } = await send(site, '/api/v1/player/code', {}, { email: user + '@example.test' })
  const code = await readFile(join(root, 'mail', file), 'utf8')
  const r = await fetch(site + '/api/v1/player/login', {
    headers: { Origin: site, 'content-type': 'application/json' },
    method: 'POST',
    body: JSON.stringify({ id, code }),
  })
  assert.equal(r.status, 200)
  const account = await r.json()
  return { cookie: r.headers.get('set-cookie').split(';')[0], 'x-player': account.player.id }
}
try {
  app = await cluster({ root, port: 5750, pgPort: 15750, p27: true })
  const [player, admin, , creator] = app.origins
  const staff = {
    authorization: 'Bearer ' + (await readFile(join(root, 'operator.key'), 'utf8')).trim(),
  }
  const [applicant, reader, b] = await Promise.all([
    login(player, 'player'),
    login(player, 'reader'),
    login(player, 'visitor'),
  ])
  const creators = '/api/v1/admin/operations/creators'
  await send(player, '/api/v1/player/creator/apply', applicant, { reason: '测试玩家体验' })
  const row = (await send(admin, creators, staff)).items.find((v) => v.id === applicant['x-player'])
  await send(admin, creators + '/' + row.id, staff, { revision: row.revision, status: 'active' })
  const owner = await login(creator, 'studio')
  const id = 'trial-' + randomUUID()
  const source = unzipSync(await readFile('Server/dist-p27/samples/canvas-2d.zip'))
  const game = '/api/v1/creator/games/' + id
  const publish = async (n) => {
    const manifest = {
      ...JSON.parse(Buffer.from(source['game.json']).toString()),
      id,
      title: '试玩版本 ' + n,
      offline: n === 2 ? 'allow' : 'online',
    }
    const archive = Buffer.from(
      zipSync({ ...source, 'game.json': Buffer.from(JSON.stringify(manifest)) }),
    )
    const { snapshot, revision } = await send(creator, '/api/v1/creator/uploads', owner, archive)
    const start = Date.now()
    for (;;) {
      const check = await send(creator, game + '/' + snapshot + '/checks', owner)
      if (check.state === 'pass') break
      assert.ok(
        Date.now() - start < 45000 && check.state !== 'failed',
        JSON.stringify({ ...check, image: undefined }).slice(0, 1200),
      )
      await new Promise((r) => setTimeout(r, 650))
    }
    const next = await send(creator, game + '/decision', owner, {
      action: 'community',
      snapshot,
      revision,
    })
    if (n === 1) {
      const submitted = await send(creator, game + '/decision', owner, {
        action: 'submit',
        snapshot,
        revision: next.revision,
      })
      await send(admin, '/api/v1/admin/review/' + id + '/decision', staff, {
        action: 'approve',
        snapshot,
        revision: submitted.revision,
      })
    }
    return { snapshot, revision: next.revision }
  }
  const one = await publish(1),
    two = await publish(2)
  const base = '/api/v1/player/social/',
    work = base + 'works/' + id + '/',
    permit = base + 'offline/' + id + '/'
  await send(player, permit + one.snapshot + '?channel=recommended', reader, undefined, 403)
  await send(player, permit + two.snapshot, reader)
  await send(player, work + one.snapshot, reader, undefined, 404)
  const path = work + two.snapshot
  const update = (data, status) => send(player, path, reader, data, status)
  const batch = async (data) => Promise.all(Array.from({ length: 8 }, () => update(data)))
  await batch({ kind: 'open', nonce: randomUUID() })
  const commentNonce = randomUUID()
  await batch({ kind: 'comment', nonce: commentNonce, body: '测试留言' })
  await update({ kind: 'comment', nonce: commentNonce, body: '不同的内容' }, 409)
  await batch({ kind: 'like', on: true })
  const view = await send(player, path, b)
  assert.deepEqual([view.likes, view.opens, view.comments.length, view.liked], [1, 1, 1, false])
  await send(player, path, {}, { kind: 'like', on: true }, 401)
  await batch({ kind: 'report', reason: '举报作品' })
  await send(player, path, b, { kind: 'report', comment: view.comments[0].id, reason: '举报评论' })
  const reports = '/api/v1/admin/operations/social/works'
  const queue = await send(admin, reports, staff)
  assert.equal(queue.length, 2)
  for (const item of queue)
    await send(admin, reports, staff, { id: item.id, decision: item.body ? 'hide' : 'dismiss' })
  assert.equal((await send(player, path, b)).comments.length, 0)
  await send(player, base + 'players/' + view.author + '/follow', reader, { on: true })
  const tab = await send(
    player,
    base + 'discover?channel=following&stats=snapshot&q=' + encodeURIComponent(view.name),
    reader,
  )
  assert.deepEqual([tab.items[0].id, tab.items[0].likes, tab.items[0].plays], [id, 1, 1])
  console.log(
    'PASS version isolation, duplicate opens, comments, reports, follows and author search',
    nodes.size,
    'instances',
  )
  browser = await chromium.launch()
  const ctx = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  const [name, value] = reader.cookie.split('=')
  await ctx.addCookies([{ url: player, name, value, httpOnly: true, sameSite: 'Strict' }])
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/404|ERR_INTERNET_DISCONNECTED/.test(m.text()))
      console.log('Browser:', m.text().slice(0, 155))
  })
  page.setDefaultTimeout(12000)
  const shot = async (name) => {
    await page.screenshot({ path: 'test-results/p27/player/' + name + '.png', fullPage: true })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      name + ' overflow',
    )
  }
  const button = (label) => page.getByRole('button', { name: label, exact: true }).first()
  await page.goto(player + '/p/' + id)
  await page.waitForSelector('#pane[data-state="demo"]')
  await button('发布评论').waitFor()
  await shot('portrait')
  await button('分享 · 二维码').click()
  await page.waitForSelector('.work-sheet canvas')
  await shot('share')
  await button('关闭').click()
  await page.setViewportSize({ width: 844, height: 390 })
  await shot('landscape')
  await page.setViewportSize({ width: 320, height: 568 })
  await shot('small')
  await button('开始游戏').click()
  await page.waitForSelector('#pane[data-state="play"]')
  await button('退出本局').click()
  await button('保存离线').click()
  await page.waitForSelector('.social-toast:not([hidden])')
  assert.match(await page.locator('.social-toast').innerText(), /已保存/)
  await page.goto(player + '/playback.html')
  await button('开玩').waitFor()
  await ctx.setOffline(true)
  await button('开玩').click()
  await page.waitForSelector('#pane[data-state="demo"]')
  await ctx.setOffline(false)
  await page.goto(player + '/g/' + id)
  await page.waitForSelector('#stage[data-state="demo"]')
  await page.click('#recent')
  await button('试玩版本 2').waitFor()
  await page.keyboard.press('Escape')
  await page.click('#discover')
  await page.waitForSelector('.cp-game')
  await shot('discover')
  await page.route('**/api/v1/channels/community/*', (route) => route.abort('internetdisconnected'))
  await page.goto(player + '/p/' + id)
  await button('重新加载').waitFor()
  await button('返回首页').waitFor()
  await page.unroute('**/api/v1/channels/community/*')
  await button('重新加载').click()
  await page.waitForSelector('#pane[data-state="demo"]')
  await send(creator, game + '/decision', owner, { ...two, action: 'withdraw' })
  await send(player, permit + two.snapshot, reader, undefined, 404)
  await page.goto(player + '/playback.html')
  await button('开玩').click()
  await page.waitForSelector('.social-toast:not([hidden])')
  assert.equal(
    await page.evaluate(async () => (await (await caches.open('flipplay-licensed-v1')).keys()).length),
    0,
  )
  assert.ok(
    (await send(admin, '/api/v1/admin/operations/social/experience', staff)).some(
      (row) => row.kind === 'community' && row.success > 0,
    ),
  )
  assert.ok(nodes.size >= 2)
  assert.deepEqual(errors, [])
  console.log('PASS mobile layouts, QR, authorized offline, revocation, recent and device samples')
} finally {
  await browser?.close()
  await app?.stop()
  if (app) await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
