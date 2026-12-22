import type { Page } from '@playwright/test'
import { expect, test, player } from '../../../../Common/Tools/p1-test'

const url = player + '/?game=webgl'
const stage = (p: Page) => p.locator('#stage')
const active = (p: Page, id: string) =>
  expect(stage(p)).toHaveAttribute('data-renderer', id, { timeout: 9000 })
const scene = (p: Page) => p.frames().find((f) => f.url().includes('/games/webgl/'))!

test('待机只画首帧，接管才申请图形设备，手选偏好不影响别的游戏', async ({ page, site }) => {
  expect(site).toBeDefined()
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', {
      value: {
        requestAdapter: async () => {
          document.body.dataset.requested = 'true'
          return null
        },
      },
    })
  })
  await page.goto(player + '/?game=canvas-2d')
  await expect(page.locator('#graphics')).toBeHidden()
  await expect(page.locator('.standby[data-ready=true] iframe[src*="/games/webgl/"]')).toHaveCount(1, {
    timeout: 8000,
  })
  const game = scene(page)
  expect(await game.evaluate(() => document.body.dataset.requested)).toBeUndefined()
  await expect(game.locator('canvas[data-renderer=canvas2d]')).toHaveCount(1)
  await page.locator('#next').click()
  await active(page, 'webgl2')
  expect(scene(page)).toBe(game)
  expect(await game.evaluate(() => document.body.dataset.requested)).toBe('true')
  await expect(stage(page)).toHaveAttribute('data-render-reason', 'fallback')
  await page.locator('#graphics').click()
  await page.locator('[data-preference=canvas2d]').click()
  await active(page, 'canvas2d')
  await page.goto(url)
  await active(page, 'canvas2d')
  expect(await scene(page).evaluate(() => document.body.dataset.requested)).toBeUndefined()
  await page.locator('#next').click()
  await expect(page.locator('#graphics')).toBeHidden()
  await expect(stage(page)).not.toHaveAttribute('data-renderer', /.+/)
})

test('游玩时依次丢失 WebGL 2 和 1，进度与同一局保持连续', async ({ page, site }) => {
  expect(site).toBeDefined()
  let starts = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/webgl/runs')) starts++
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined })
    const post = MessagePort.prototype.postMessage
    MessagePort.prototype.postMessage = function (
      message,
      options?: StructuredSerializeOptions | Transferable[],
    ) {
      if (message?.body?.type === 'checkpoint') {
        document.body.dataset.attempt = message.body.attempt
        document.body.dataset.time = String(JSON.parse(message.body.data).race[0])
      }
      Reflect.apply(post, this, [message, options])
    }
  })
  await page.goto(url)
  await active(page, 'webgl2')
  const game = scene(page)
  const time = () => game.evaluate(() => Number(document.body.dataset.time ?? 0))
  await page.locator('#play').click()
  await expect.poll(time).toBeGreaterThan(0)
  const attempt = await game.evaluate(() => document.body.dataset.attempt)
  expect(attempt).toBeTruthy()
  for (const [kind, next] of [
    ['webgl2', 'webgl'],
    ['webgl', 'canvas2d'],
  ]) {
    const previous = await time()
    await game.evaluate((id) => {
      const gl = document.querySelector('canvas')!.getContext(id) as WebGLRenderingContext
      gl.getExtension('WEBGL_lose_context')!.loseContext()
    }, kind)
    await active(page, next)
    await expect(stage(page)).toHaveAttribute('data-render-reason', 'lost')
    await expect(stage(page)).toHaveAttribute('data-state', 'play')
    await expect.poll(time).toBeGreaterThan(previous)
    expect(await game.evaluate(() => document.body.dataset.attempt)).toBe(attempt)
    await expect(game.locator('canvas')).toHaveCount(2)
  }
  expect(starts).toBe(1)
})

test('适配器超时后忽略迟到结果，缺少所有 3D 接口仍可游玩', async ({ page, site }) => {
  expect(site).toBeDefined()
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', {
      value: {
        requestAdapter: () =>
          new Promise((resolve) =>
            setTimeout(() => {
              document.body.dataset.late = 'true'
              resolve({
                requestDevice: () => {
                  document.body.dataset.stale = 'true'
                },
              })
            }, 2300),
          ),
      },
    })
    const native = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = new Proxy(native, {
      apply(target, self, args) {
        return args[0].startsWith('webgl') ? null : Reflect.apply(target, self, args)
      },
    })
  })
  await page.goto(url)
  await active(page, 'canvas2d')
  await expect(stage(page)).toHaveAttribute('data-render-reason', 'timeout')
  const game = scene(page)
  await expect(game.locator('body')).toHaveAttribute('data-late', 'true')
  expect(await game.evaluate(() => document.body.dataset.stale)).toBeUndefined()
  await page.locator('#play').click()
  await expect(stage(page)).toHaveAttribute('data-state', 'play')
  await expect(game.locator('canvas[data-renderer=canvas2d]')).toHaveCount(1)
})

test('初始化中改选后端，过期设备释放，WebGL 2 编译失败后使用 WebGL 1', async ({ page, site }) => {
  expect(site).toBeDefined()
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', {
      value: {
        requestAdapter: async () => ({
          requestDevice: async () => {
            document.body.dataset.requested = 'true'
            return new Promise((resolve) =>
              document.addEventListener(
                'release-test-device',
                () =>
                  resolve({
                    destroy() {
                      document.body.dataset.released = 'true'
                    },
                    removeEventListener() {},
                  }),
                { once: true },
              ),
            )
          },
        }),
      },
    })
    const native = WebGL2RenderingContext.prototype.getProgramParameter
    WebGL2RenderingContext.prototype.getProgramParameter = function (program, parameter) {
      if (parameter === this.LINK_STATUS) return false
      return native.call(this, program, parameter)
    }
  })
  await page.goto(url)
  await expect(stage(page)).toHaveAttribute('data-state', 'demo')
  const game = scene(page)
  await expect(game.locator('body')).toHaveAttribute('data-requested', 'true')
  await page.locator('#graphics').click()
  await page.locator('[data-preference=webgl2]').click()
  await active(page, 'webgl')
  await expect(stage(page)).toHaveAttribute('data-render-reason', 'fallback')
  await game.evaluate(() => document.dispatchEvent(new Event('release-test-device')))
  await expect(game.locator('body')).toHaveAttribute('data-released', 'true')
  await active(page, 'webgl')
  await expect(game.locator('canvas')).toHaveCount(2)
})

test('手机触控、偏好切换、横竖屏与像素预算', async ({ browser, site }) => {
  expect(site).toBeDefined()
  const p = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    viewport: { width: 320, height: 568 },
  })
  try {
    await p.addInitScript(() => {
      Object.defineProperty(navigator, 'gpu', { value: undefined })
    })
    await p.goto(url)
    await active(p, 'webgl2')
    const game = scene(p)
    for (const [width, height] of [
      [320, 568],
      [375, 812],
      [390, 844],
      [430, 932],
      [932, 430],
      [844, 390],
      [568, 320],
    ]) {
      await p.setViewportSize({ width, height })
      await expect
        .poll(async () => {
          const host = await stage(p).boundingBox()
          const [w, h] = await game.evaluate(() => [innerWidth, innerHeight])
          return !!host && Math.abs(w - host.width) <= 1 && Math.abs(h - host.height) <= 1
        })
        .toBe(true)
      await expect
        .poll(() =>
          game.evaluate(() => {
            const c = document.querySelector('canvas')!
            return (
              c.width * c.height > 0 &&
              c.width * c.height <= 800000 &&
              Math.abs(c.width / c.height - innerWidth / innerHeight) < 0.01
            )
          }),
        )
        .toBe(true)
      const button = p.locator('#graphics')
      await expect(button).toBeInViewport({ ratio: 1 })
      await button.tap()
      const dialog = p.locator('#graphics-sheet')
      await expect(dialog).toBeInViewport({ ratio: 1 })
      expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true)
      const option = p.locator('[data-preference=canvas2d]')
      expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await option.tap()
      await active(p, 'canvas2d')
      await button.tap()
      await p.locator('[data-preference=webgl2]').tap()
      await active(p, 'webgl2')
      expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
    await p.locator('#play').tap()
    await expect(stage(p)).toHaveAttribute('data-state', 'play')
    await expect(p.locator('#graphics')).toBeHidden()
    await p.setViewportSize({ width: 390, height: 844 })
    await p.touchscreen.tap(80, 410)
    await p.touchscreen.tap(300, 410)
    await p.locator('#exit').tap()
    await expect(stage(p)).toHaveAttribute('data-state', 'demo')
    expect(scene(p)).toBe(game)
  } finally {
    await p.close()
  }
})
