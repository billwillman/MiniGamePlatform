import assert from 'node:assert/strict'
import { chromium, webkit } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Exercise the same export path a tester would use. Keep simulated observations separate.
async function exercise(engine, site, folder, plan) {
  const browser = await engine.launch()
  const name = engine.name()
  const portrait = name === 'chromium' ? { width: 320, height: 568 } : { width: 393, height: 852 }
  const landscape = { width: portrait.height, height: portrait.width }
  try {
    const context = await browser.newContext({
      viewport: portrait,
      deviceScaleFactor: name === 'chromium' ? 2 : 3,
      locale: 'zh-CN',
      hasTouch: true,
      isMobile: true,
      reducedMotion: 'reduce',
      acceptDownloads: true,
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.name))
    const shot = (label) =>
      page.screenshot({ path: join(folder, name + '-' + label + '.png'), scale: 'css' })
    // Check the composited screenshot. gl.readPixels alone misses a blank WebKit layer.
    const pixels = []
    async function raceVisible(label) {
      const image = await shot(label)
      const ratio = await page.evaluate(async (encoded) => {
        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
        const canvas = document.createElement('canvas')
        canvas.width = 64
        canvas.height = 48
        const ctx = canvas.getContext('2d')
        ctx.drawImage(bitmap, 0, 0, 64, 48)
        bitmap.close()
        const { data } = ctx.getImageData(0, 0, 64, 48)
        let bright = 0
        for (let i = 0; i < data.length; i += 4)
          if (data[i] > 140 && data[i] > data[i + 1] * 1.3 && data[i + 2] > 50) bright++
        return bright / (data.length / 4)
      }, image.toString('base64'))
      assert(ratio > 0.025, name + ' missing race background ' + label + ' (' + ratio + ')')
      pixels.push(Number(ratio.toFixed(4)))
    }
    let delayed = 0
    await page.route('**/catalog.json', async (route) => {
      delayed++
      await new Promise((ok) => setTimeout(ok, 240))
      await route.continue()
    })
    let sample
    const trace = []
    const panel = page.locator('#device-check[open]')
    const badge = page.locator('.qa-toggle')
    async function stable(size) {
      await page.setViewportSize(size)
      await page.waitForFunction(
        ({ width, height }) =>
          innerWidth === width &&
          innerHeight === height &&
          document.documentElement.scrollWidth <= innerWidth + 1 &&
          window.p28Game?.isConnected &&
          document.querySelector('#stage[data-state=play]'),
        size,
      )
      await page.waitForTimeout(300)
      const box = await badge.boundingBox()
      assert(
        box &&
          box.height >= 44 &&
          box.x >= -1 &&
          box.x + box.width <= size.width + 1 &&
          box.y >= -1 &&
          box.y + box.height <= size.height + 1,
        'QA button clipped',
      )
      await page.touchscreen.tap(Math.floor(size.width * 0.42), Math.floor(size.height * 0.48))
    }
    try {
      await page.goto(site + '/?game=webgl&qa=1')
      await page.waitForSelector('#stage[data-state=demo]')
      assert(delayed > 0)
      await page.locator('#play').tap()
      await page.waitForFunction(() => document.querySelector('.qa-toggle')?.textContent.includes('FPS'))
      await page.evaluate(() => {
        window.p28Game = document.querySelector('#stage .pane:not([inert]) iframe')
      })
      for (let i = 0; i < plan.rotationCycles; i++) {
        await stable(landscape)
        await raceVisible('landscape')
        await context.setOffline(true)
        await page.locator('.network-notice:not([hidden])').waitFor()
        if (!i) await shot('offline')
        await page.waitForTimeout(700)
        const start = performance.now()
        await context.setOffline(false)
        await page.getByText('连接已恢复', { exact: false }).first().waitFor()
        // A restored browser signal alone does not prove the application is reachable.
        const ready = await page.evaluate(async () => {
          const response = await fetch('/readyz', {
            cache: 'no-store',
            signal: AbortSignal.timeout(5000),
          })
          return response.ok && (await response.json()).ready
        })
        assert(ready)
        trace.push(Math.ceil(performance.now() - start))
        await stable(portrait)
        await raceVisible('portrait')
      }
      const end = Date.now() + plan.mobileSeconds * 1800
      // Timer interruptions and backgrounding can shorten actual frame coverage.
      let remaining = plan.mobileSeconds
      do {
        const wait = Math.max(2000, Math.ceil(remaining * 1000))
        for (let i = 0; i < wait; i += 5000) {
          await page.waitForTimeout(Math.min(wait - i, 5000))
          await page.touchscreen.tap(
            Math.round(portrait.width * (i % 10000 ? 0.4 : 0.6)),
            Math.round(portrait.height * 0.48),
          )
        }
        await badge.tap()
        await panel.waitFor()
        const bounds = await panel.boundingBox()
        assert(
          bounds &&
            bounds.x >= -1 &&
            bounds.y >= -1 &&
            bounds.x + bounds.width <= portrait.width + 1 &&
            bounds.y + bounds.height <= portrait.height + 1,
        )
        const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.qa-save').tap()])
        sample = JSON.parse(await readFile(await file.path(), 'utf8'))
        await shot('device')
        await panel.getByRole('button', { name: '关闭' }).tap()
        remaining = plan.mobileSeconds - sample.seconds
      } while (remaining > 0 && Date.now() < end)
      assert(sample.seconds >= plan.mobileSeconds && sample.offline >= plan.rotationCycles)
      assert.equal(sample.game, 'webgl')
      assert(
        await page.evaluate(
          () => window.p28Game.isConnected && document.querySelector('#stage').dataset.state === 'play',
        ),
      )
      assert.deepEqual(errors, [])
      return {
        engine: name,
        version: browser.version(),
        simulated: true,
        pixels,
        retained: true,
        delayMs: 240,
        resumeMs: trace,
        sample: { ...sample, simulated: true },
      }
    } catch (e) {
      await shot('failure').catch(() => {})
      throw e
    }
  } finally {
    await browser.close()
  }
}
export async function mobileSoak(site, folder, plan) {
  await mkdir(folder, { recursive: true })
  const cases = await Promise.allSettled(
    [chromium, webkit].map((engine) => exercise(engine, site, folder, plan)),
  )
  for (const c of cases) if (c.status === 'rejected') throw c.reason
  return cases.map((c) => c.value)
}
