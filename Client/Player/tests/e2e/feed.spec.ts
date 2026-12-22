import { test, expect, type Page } from '@playwright/test'

const demo = async (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-state', 'demo')
const play = async (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-state', 'play')

test('独立端口、沙箱、演示接管和音游重开', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(res.url())
  })
  await page.goto('/')
  await demo(page)
  await expect(page.locator('#games img')).toHaveCount(3)
  const frame = page.locator('iframe')
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
  await expect(frame).toHaveAttribute('src', /5211\/canvas-2d\//)
  await expect(page.locator('#score')).not.toHaveText('0')
  const before = Number(await page.locator('#score').innerText())
  await page.locator('#touch').click()
  await play(page)
  expect(Number(await page.locator('#score').innerText())).toBeGreaterThanOrEqual(before)
  await page.keyboard.press('Escape')
  await demo(page)
  await page.keyboard.press('ArrowDown')
  await demo(page)
  await expect(page.locator('#title')).toHaveText('霓虹疾驰')
  await expect(page.frameLocator('iframe').locator('canvas')).toHaveCount(2)
  await page.locator('#touch').hover()
  await page.mouse.wheel(0, 350)
  await demo(page)
  await expect(page.locator('#title')).toHaveText('节拍脉冲')
  await expect(page.locator('#score')).not.toHaveText('0')
  await page.locator('#touch').click()
  await play(page)
  await expect(page.locator('#score')).toHaveText('0')
  await expect(frame).toHaveCount(1)
  expect(errors).toEqual([])
})

test('切换时断开旧游戏，暂停与恢复声音，拒绝过期回调', async ({ page }) => {
  // Observe the public browser primitives without adding test APIs to the player.
  await page.addInitScript(() => {
    if (window !== top) return
    const probe = { tones: 0, messages: [] as string[], stops: 0 }
    Object.assign(window, { probe })
    const send = MessagePort.prototype.postMessage
    MessagePort.prototype.postMessage = function (
      this: MessagePort,
      m,
      opts?: Transferable[] | StructuredSerializeOptions,
    ) {
      if (m?.body?.type === 'run') probe.messages.push(m.body.mode)
      if (m?.body?.type === 'dispose') probe.stops++
      return send.call(this, m, Array.isArray(opts) ? { transfer: opts } : opts)
    }
    const make = AudioContext.prototype.createOscillator
    AudioContext.prototype.createOscillator = function () {
      probe.tones++
      return make.call(this)
    }
  })
  const snapshot = () =>
    page.evaluate(
      () => (window as unknown as { probe: { tones: number; messages: string[]; stops: number } }).probe,
    )
  await page.goto('/')
  await demo(page)
  await page.locator('#sound').click()
  await expect.poll(async () => (await snapshot()).tones).toBeGreaterThan(0)
  await page.locator('#guide').click()
  expect((await snapshot()).messages.at(-1)).toBe('pause')
  const before = await snapshot()
  await page.waitForTimeout(1250)
  expect((await snapshot()).tones).toBe(before.tones)
  await page.locator('#close').click()
  await expect.poll(async () => (await snapshot()).messages.at(-1)).toBe('demo')
  await page.locator('#sound').click()
  await page.locator('#next').click()
  await demo(page)
  expect((await snapshot()).stops).toBe(1)
  await page.evaluate(() =>
    window.postMessage(
      { version: 1, session: 'old', body: { type: 'state', mode: 'demo', score: 999 } },
      '*',
    ),
  )
  await page.waitForTimeout(500)
  await expect(page.locator('#score')).not.toHaveText('999')
  expect((await snapshot()).tones).toBe(before.tones)
})

test('收藏在浏览器内可恢复，专注模式可返回', async ({ page }) => {
  await page.goto('/')
  await demo(page)
  await page.locator('#favorite').click()
  await page.reload()
  await demo(page)
  await page.locator('[data-filter=saved]').click()
  await expect(page.locator('.tile')).toHaveCount(1)
  await page.locator('#zoom').click()
  await expect(page.locator('body')).toHaveClass('focus')
  await page.keyboard.press('Escape')
  await expect(page.locator('body')).not.toHaveClass('focus')
  await page.locator('#favorite').click()
  await expect(page.locator('.empty')).toBeVisible()
  await page.locator('[data-filter=all]').click()
  await expect(page.locator('.tile')).toHaveCount(3)
})

test('首屏清单错误后可重试，游戏卡死后可以切走', async ({ page }) => {
  await page.route('**/catalog.json', (r) => r.fulfill({ status: 503 }), { times: 1 })
  await page.goto('/')
  await expect(page.locator('#retry')).toBeVisible()
  await page.route(
    '**/canvas-2d/',
    (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<script>onmessage=e=>{const {session}=e.data;e.ports[0].postMessage({version:1,session,body:{type:"ready"}})}<\/script>',
      }),
    { times: 1 },
  )
  await page.locator('#retry').click()
  await demo(page)
  await expect(page.locator('#reason')).toHaveText('游戏响应超时', { timeout: 6500 })
  await expect(page.locator('iframe')).toHaveCount(0)
  await page.locator('#next').click()
  await demo(page)
  await page.locator('#prev').click()
  await demo(page)
})

test('窄屏与旋转后可滑动、接管和退出，导航不遮挡', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  await demo(page)
  expect(
    await page.evaluate(
      () =>
        document.querySelector('.brand')!.getBoundingClientRect().right <
        document.querySelector('nav')!.getBoundingClientRect().left,
    ),
  ).toBe(true)
  await page.mouse.move(150, 350)
  await page.mouse.down()
  await page.mouse.move(150, 180, { steps: 4 })
  await page.mouse.up()
  await demo(page)
  await expect(page.locator('#title')).toHaveText('霓虹疾驰')
  await page.setViewportSize({ width: 844, height: 390 })
  await page.locator('#play').click()
  await play(page)
  await page.locator('#exit').click()
  await demo(page)
  await expect(page.locator('iframe')).toHaveCount(1)
})

test('快速滑过正在加载的游戏，晚到的页面不会抢占当前局', async ({ page }) => {
  await page.goto('/')
  await demo(page)
  let release: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/webgl/', async (route) => {
    await pending
    await route.continue()
  })
  const request = page.waitForRequest('**/webgl/')
  await page.keyboard.press('ArrowDown')
  await request
  await expect(page.locator('#stage')).toHaveAttribute('data-state', 'loading')
  await page.keyboard.press('ArrowDown')
  release!()
  await demo(page)
  await expect(page.locator('#title')).toHaveText('节拍脉冲')
  await expect(page.locator('iframe')).toHaveAttribute('src', /rhythm\//)
  await expect(page.locator('.pane')).toHaveCount(1)
  await expect(page.locator('iframe')).toHaveCount(1)
})

test('触屏点击可以接管，切换横竖屏不会重载当前局', async ({ browser }) => {
  const page = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  })
  await page.goto('/')
  await demo(page)
  const instance = page.frames().find((f) => f !== page.mainFrame())
  await page.tap('#touch')
  await play(page)
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(page.locator('#exit')).toBeVisible()
  expect(page.frames()[1]).toBe(instance)
  await page.tap('#exit')
  await demo(page)
  await page.close()
})
