import { readFile } from 'node:fs/promises'
import { test, expect, player, admin } from '../../../../Common/Tools/p1-test'
import type { Page } from '@playwright/test'
import type { Overview, Project } from '@mini/contracts'

const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-state', 'demo')
const warm = (page: Page) =>
  expect(page.locator('.standby[data-ready=true] iframe')).toHaveCount(1, { timeout: 8000 })
const start = player + '/?game=canvas-2d'

test('待机不计曝光，切换复用同一个 iframe，接管回收待机实例', async ({ page, site, request }) => {
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  const counts = async () =>
    (
      (await (
        await request.get(admin + '/api/v1/admin/operations/overview', { headers })
      ).json()) as Overview
    ).games
  const before = await counts()
  const events: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/player/games/')) events.push(r.url())
  })
  await page.goto(start)
  await ready(page)
  await warm(page)
  const frame = page.locator('.standby iframe')
  const title = await frame.getAttribute('title')
  const url = (await frame.getAttribute('src'))!
  const id = url.split('/')[4]
  const original = page.frame({ url })
  expect(original).not.toBeNull()
  await page.waitForTimeout(1200)
  expect((await counts()).find((g) => g.id === id)).toEqual(before.find((g) => g.id === id))
  expect(events.some((path) => path.includes('/games/' + id + '/'))).toBe(false)
  await expect(page.locator('.standby')).toHaveAttribute('inert', '')
  const index = page.waitForResponse((r) => r.url() === player + '/catalog.json')
  await page.locator('#next').click()
  expect((await index).status()).toBe(304)
  await expect(page.locator('#title')).toHaveText(title!)
  await ready(page)
  await expect(page.locator('#stage')).toHaveAttribute('data-load', 'warm')
  expect(page.frame({ url })).toBe(original)
  await warm(page)
  await page.locator('#play').click()
  await expect(page.locator('iframe')).toHaveCount(1)
  await expect(page.locator('#stage')).toHaveAttribute('data-state', 'play')
  await page.waitForTimeout(1300)
  await expect(page.locator('iframe')).toHaveCount(1)
})

test('省流与后台暂停，恢复后可继续，连续切换只保留最后一次选择', async ({ page, site }) => {
  expect(site).toBeDefined()
  await page.addInitScript(() => {
    const net = Object.assign(new EventTarget(), { saveData: true, effectiveType: '4g' })
    Object.defineProperty(navigator, 'connection', { value: net })
  })
  await page.goto(start)
  await ready(page)
  await expect(page.locator('#preload')).toContainText('当前网络')
  await page.waitForTimeout(1250)
  await expect(page.locator('iframe')).toHaveCount(1)
  await page.evaluate(() => {
    const net = (navigator as Navigator & { connection: EventTarget & { saveData: boolean } }).connection
    net.saveData = false
    net.dispatchEvent(new Event('change'))
  })
  await warm(page)
  const visibility = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { value, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await visibility(true)
  await expect(page.locator('iframe')).toHaveCount(1)
  await visibility(false)
  await warm(page)
  await page.evaluate(() => {
    for (let n = 0; n < 15; n++) document.getElementById('next')!.click()
  })
  await ready(page)
  await expect(page.locator('#title')).toHaveText('落日飞行')
  await warm(page)
  await expect(page.locator('iframe')).toHaveCount(2)
  await expect(page.locator('.pane:not(.standby) iframe')).toHaveCount(1)
})

test('手机横竖屏的预载开关与偏好保存，窄屏不会横向溢出', async ({ browser, site }) => {
  expect(site).toBeDefined()
  const p = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 320, height: 568 },
  })
  await p.goto(start)
  await ready(p)
  await warm(p)
  const toggle = p.getByRole('switch', { name: '预载下一款' })
  for (const [width, height] of [
    [320, 568],
    [375, 812],
    [390, 844],
    [430, 932],
    [568, 320],
    [667, 375],
    [844, 390],
    [932, 430],
  ]) {
    await p.setViewportSize({ width, height })
    await p.locator('#library').tap()
    await expect(toggle).toBeInViewport({ ratio: 1 })
    await expect(p.locator('#dismiss')).toBeInViewport({ ratio: 1 })
    expect(
      await p
        .locator('#library-sheet')
        .evaluate(
          (el) => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth,
        ),
    ).toBe(true)
    expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    if (width === 320) {
      await toggle.tap()
      await expect(p.locator('iframe')).toHaveCount(1)
    }
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await p.locator('#dismiss').tap()
  }
  await p.reload()
  await ready(p)
  await p.waitForTimeout(1600)
  await expect(p.locator('iframe')).toHaveCount(1)
  await p.locator('#library').tap()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.tap()
  await p.locator('#dismiss').tap()
  await warm(p)
  await p.close()
})

test('预热后下架，切换丢弃旧快照，重新发布后可重新打开', async ({ page, request, site }) => {
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  const api = admin + '/api/v1/admin/games'
  await page.goto(start)
  await warm(page)
  const url = (await page.locator('.standby iframe').getAttribute('src'))!
  const id = url.split('/')[4]
  const project = ((await (await request.get(api, { headers })).json()) as Project[]).find(
    (g) => g.id === id,
  )!
  const decide = (action: string, revision: number) =>
    request.post(api + '/' + id + '/decision', {
      headers,
      data: { action, revision, snapshot: project.live, reviewed: true },
    })
  expect((await decide('unpublish', project.revision)).status()).toBe(200)
  try {
    const recheck = page.waitForResponse((r) => r.url() === player + '/catalog.json')
    await page.locator('#next').click()
    expect((await recheck).status()).toBe(200)
    await ready(page)
    await expect(page.locator('iframe[src="' + url + '"]')).toHaveCount(0)
    await expect(page.locator('.tile')).toHaveCount(2)
  } finally {
    expect((await decide('publish', project.revision + 1)).status()).toBe(200)
  }
  await page.goto(player + '/?game=' + id)
  await ready(page)
  await expect(page.locator('.pane:not(.standby) iframe')).toHaveAttribute('src', url)
})

test('手机预算按清单大小判断，超限和未声明待机能力的游戏只按需加载', async ({ browser, site }) => {
  expect(site).toBeDefined()
  const page = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  let large = true
  await page.route('**/catalog.json', async (route) => {
    const response = await route.fetch()
    const catalog = await response.json()
    for (const game of catalog.games) {
      if (large) game.bytes = 512 * 1024 + 1
      else delete game.manifest.preload
    }
    await route.fulfill({ json: catalog })
  })
  for (const oversize of [true, false]) {
    large = oversize
    await page.goto(start)
    await ready(page)
    await expect(page.locator('#preload small')).toHaveText('下一款按需加载')
    await page.waitForTimeout(1450)
    await expect(page.locator('iframe')).toHaveCount(1)
    await page.locator('#library').tap()
    await page.locator('.tile[aria-current="false"]').first().tap()
    await expect(page.locator('#title')).not.toHaveText('落日飞行')
    await ready(page)
    await expect(page.locator('#stage')).toHaveAttribute('data-load', 'cold')
  }
  await page.close()
})

test('待机资源失败不影响当前演示，下一次显式打开可冷启动', async ({ page, site }) => {
  expect(site).toBeDefined()
  let blocked = false
  await page.route('**/games/**', async (route) => {
    if (
      !blocked &&
      route.request().isNavigationRequest() &&
      !route.request().url().includes('/canvas-2d/')
    ) {
      blocked = true
      return route.abort()
    }
    await route.continue()
  })
  await page.goto(start)
  await ready(page)
  await expect(page.locator('#preload small')).toContainText('稍后再试', { timeout: 11000 })
  expect(blocked).toBe(true)
  await ready(page)
  await expect(page.locator('iframe')).toHaveCount(1)
  await page.locator('#next').click()
  await expect(page.locator('#title')).not.toHaveText('落日飞行')
  await ready(page)
  await expect(page.locator('#stage')).toHaveAttribute('data-load', 'cold')
})
