import { expect, test, player, mailCode } from '../../../../Common/Tools/p1-test'
import type { Page } from '@playwright/test'
import type { Save } from '@mini/contracts'

const flight = player + '/?game=canvas-2d'
const base = player + '/api/v1/player'
const state = (p: Page, mode: string) => expect(p.locator('#stage')).toHaveAttribute('data-state', mode)
const row = (p: Page, game: string) => p.locator('#recent-list article[data-game="' + game + '"]')
const visit = async (p: Page, url: string) => {
  await p.goto(url)
  await state(p, 'demo')
}
async function playOnce(p: Page) {
  await p.locator('#play').click()
  await state(p, 'play')
  await p.waitForTimeout(690)
  await p.locator('#play').click()
  await state(p, 'demo')
}
async function login(page: Page, key: string, email: string) {
  const { id, file } = await (await page.request.post(base + '/code', { data: { email } })).json()
  expect(
    (await page.request.post(base + '/login', { data: { id, code: await mailCode(key, file) } })).ok(),
  ).toBe(true)
}

test('游客演示与待机不入列表，真实开局去重、最近优先，管理不影响收藏', async ({ page, site }) => {
  expect(site).toBeDefined()
  let cloud = 0
  page.on('request', (r) => {
    if (r.url().includes('/player/recent')) cloud++
  })
  await visit(page, flight)
  await expect(page.locator('.standby[data-ready=true] iframe')).toHaveCount(1, { timeout: 8000 })
  await page.locator('#recent').click()
  await expect(page.locator('.recent-empty')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('#favorite').click()
  await playOnce(page)
  await visit(page, player + '/?game=webgl')
  await playOnce(page)
  await visit(page, flight)
  await playOnce(page)
  await page.reload()
  await page.locator('#recent').click()
  await expect(page.locator('#recent-list strong')).toHaveText(['落日飞行', '霓虹疾驰'])
  await expect(page.locator('#recent-source')).toContainText('本机')
  await page.locator('#recent-manage').click()
  await row(page, 'canvas-2d').locator('button').click()
  await expect(row(page, 'canvas-2d')).toHaveCount(0)
  await page.locator('#recent-manage').click()
  await row(page, 'webgl').locator('button').click()
  await state(page, 'play')
  await expect(page.locator('#title')).toHaveText('霓虹疾驰')
  await visit(page, flight)
  await expect(page.locator('#favorite')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#recent').click()
  await expect(page.locator('#recent-list article')).toHaveCount(1)
  expect(cloud).toBe(0)
})

test('登录跨设备从最近列表接续真实进度，读取失败和重复点击不多开局', async ({ page, site, browser }) => {
  const phone = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
    viewport: { width: 390, height: 844 },
  })
  const email = 'p6-resume@example.test'
  const saved = async (): Promise<Save> =>
    (await page.request.get(base + '/games/canvas-2d/saves/auto')).json()
  try {
    await login(page, site.keyFile, email)
    await visit(page, flight)
    await playOnce(page)
    await expect.poll(async () => (await saved()).revision).toBe(1)
    const before = JSON.parse((await saved()).data!).flight[0]
    await login(phone, site.keyFile, email)
    let starts = 0
    phone.on('request', (r) => {
      if (r.url().endsWith('/canvas-2d/runs')) starts++
    })
    await visit(phone, player + '/?game=webgl')
    await phone.locator('#recent').tap()
    const launch = row(phone, 'canvas-2d').locator('button')
    await expect(launch).toContainText('继续')
    await phone.route('**/canvas-2d/saves/auto', (route) => route.abort(), { times: 1 })
    await launch.tap()
    await expect(phone.locator('#recent-status')).toContainText('无法确认云存档')
    expect(starts).toBe(0)
    await expect(phone.locator('#title')).toHaveText('霓虹疾驰')
    await launch.evaluate((el) => {
      ;(el as HTMLButtonElement).click()
      ;(el as HTMLButtonElement).click()
    })
    await state(phone, 'play')
    await expect(phone.locator('#title')).toHaveText('落日飞行')
    await phone.waitForTimeout(810)
    await phone.locator('#exit').tap()
    await expect.poll(async () => (await saved()).revision).toBe(2)
    expect(JSON.parse((await saved()).data!).flight[0]).toBeGreaterThan(before)
    expect(starts).toBe(1)
    await phone.locator('#recent').tap()
    await phone.locator('#recent-manage').tap()
    await row(phone, 'canvas-2d').locator('button').tap()
    await expect(phone.locator('.recent-empty')).toBeVisible()
    expect((await saved()).revision).toBe(2)
    await page.locator('#recent').click()
    await expect(page.locator('.recent-empty')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('flipplay.recent.v1'))).toBeNull()
  } finally {
    await phone.close()
  }
})

test('弱网重试、过期响应与下架保护，不接管其他游戏', async ({ page, site }) => {
  expect(site).toBeDefined()
  await visit(page, flight)
  await playOnce(page)
  await visit(page, player + '/?game=rhythm')
  await page.route('**/catalog.json?ids=canvas-2d', (r) => r.abort(), { times: 1 })
  await page.locator('#recent').click()
  await expect(page.locator('#recent-retry')).toBeVisible()
  await page.locator('#recent-retry').click()
  const launch = row(page, 'canvas-2d').locator('button')
  await expect(launch).toBeVisible()
  await page.route(
    '**/catalog.json?ids=canvas-2d',
    (r) => r.fulfill({ json: { version: 1, directory: { revision: '1', next: null }, games: [] } }),
    { times: 1 },
  )
  await launch.click()
  await expect(page.locator('#recent-status')).toContainText('已更新或下架')
  await expect(page.locator('#title')).toHaveText('节拍脉冲')
  let unblock!: () => void
  const gate = new Promise<void>((r) => (unblock = r))
  await page.route(
    '**/catalog.json?ids=canvas-2d',
    async (r) => {
      await gate
      await r.continue().catch(() => {})
    },
    { times: 1 },
  )
  const wait = page.waitForRequest('**/catalog.json?ids=canvas-2d')
  await launch.click()
  await wait
  await page.locator('#recent-close').click()
  unblock()
  await page.waitForTimeout(400)
  await state(page, 'demo')
  await expect(page.locator('#title')).toHaveText('节拍脉冲')
  await page.locator('#recent').click()
  await expect(launch).toBeVisible()
})

test('手机长列表可触及最后一项，关闭和管理固定可用', async ({ browser, site }) => {
  expect(site).toBeDefined()
  const p = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 320, height: 568 },
  })
  try {
    await visit(p, flight)
    const catalog = await (await p.request.get(player + '/catalog.json?ids=canvas-2d')).json()
    const games = Array.from({ length: 24 }, (_, i) => ({
      ...catalog.games[0],
      manifest: { ...catalog.games[0].manifest, id: 'demo-' + i, title: '横竖屏长标题测试 · ' + i },
    }))
    await p.evaluate(
      (ids) =>
        localStorage.setItem(
          'flipplay.recent.v1',
          JSON.stringify(ids.map((id) => ({ id, playedAt: Date.now() }))),
        ),
      games.map((g) => g.manifest.id),
    )
    await p.route('**/catalog.json?ids=demo-*', (r) => r.fulfill({ json: { ...catalog, games } }))
    await p.locator('#recent').tap()
    await expect(p.locator('#recent-list article')).toHaveCount(24)
    for (const [width, height] of [
      [320, 568],
      [568, 320],
    ]) {
      await p.setViewportSize({ width, height })
      await p.locator('#recent-list').evaluate((n) => {
        n.scrollTop = n.scrollHeight
      })
      await expect(row(p, 'demo-23').locator('button')).toBeInViewport({ ratio: 1 })
      await expect(p.locator('#recent-manage')).toBeInViewport({ ratio: 1 })
      await expect(p.locator('#recent-close')).toBeInViewport({ ratio: 1 })
    }
    await p.locator('#recent-manage').tap()
    await row(p, 'demo-23').locator('button').tap()
    await expect(p.locator('#recent-list article')).toHaveCount(23)
  } finally {
    await p.close()
  }
})

test('手机最近入口、横竖屏、模拟安全区与存储受限', async ({ browser, site }) => {
  expect(site).toBeDefined()
  const p = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    viewport: { width: 320, height: 568 },
  })
  try {
    await p.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw Error('private')
        },
      })
    })
    await visit(p, flight)
    await p.locator('#play').tap()
    await state(p, 'play')
    await p.locator('#exit').tap()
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
      await p.evaluate(() => {
        const s = document.documentElement.style
        s.setProperty('--left', innerWidth > 800 ? '46px' : '14px')
        s.setProperty('--right', innerWidth > 800 ? '24px' : '14px')
        s.setProperty('--safeTop', innerHeight > 800 ? '40px' : '0px')
        s.setProperty('--safeBottom', innerHeight > 700 ? '34px' : '0px')
      })
      const overlapping = await p
        .locator('.bar button:visible,nav button:visible,.brand:visible,.score:visible')
        .evaluateAll((elements) => {
          const boxes = elements.map((e) => e.getBoundingClientRect())
          return boxes.some((a, i) =>
            boxes
              .slice(i + 1)
              .some((b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom),
          )
        })
      expect(overlapping, 'header at ' + width).toBe(false)
      await expect(p.locator('#recent')).toBeInViewport({ ratio: 1 })
      await p.locator('#recent').tap()
      await expect(p.locator('#recent-source')).toContainText('本页')
      const sheet = p.locator('#recent-sheet')
      await expect(sheet).toBeInViewport({ ratio: 1 })
      expect(await sheet.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true)
      await expect(row(p, 'canvas-2d').locator('button')).toBeInViewport({ ratio: 1 })
      await p.locator('#recent-close').tap()
      await expect(sheet).not.toBeVisible()
    }
  } finally {
    await p.close()
  }
})
