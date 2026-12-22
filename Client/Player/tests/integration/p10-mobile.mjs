import assert from 'node:assert/strict'
import { chromium, webkit } from '@playwright/test'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export async function mobile(player, folder) {
  await mkdir(folder, { recursive: true })
  const cases = []
  for (const engine of [chromium, webkit]) {
    const name = engine.name()
    const browser = await engine.launch(
      name === 'chromium' ? { args: ['--enable-unsafe-swiftshader'] } : undefined,
    )
    try {
      const portrait = name === 'webkit' ? { width: 390, height: 844 } : { width: 360, height: 780 }
      const context = await browser.newContext({
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
        viewport: portrait,
        locale: 'zh-CN',
        acceptDownloads: true,
      })
      const page = await context.newPage()
      page.setDefaultTimeout(10000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      const shots = async (label) =>
        page.screenshot({ path: join(folder, name + '-' + label + '.png'), scale: 'css' })
      try {
        await page.goto(player + '/?game=canvas-2d')
        await page.locator('#stage[data-state=demo]').waitFor()
        assert.equal(await page.locator('.qa-toggle').count(), 0)
        let delayed = 0
        await page.route('**/catalog.json', async (r) => {
          delayed++
          await new Promise((ok) => setTimeout(ok, 180))
          await r.continue()
        })
        await page.goto(player + '/?game=webgl&qa=1')
        await page.locator('#stage[data-state=demo]').waitFor()
        await page.locator('#play').tap()
        await page.locator('#stage[data-state=play]').waitFor()
        await page.waitForFunction(() =>
          document.querySelector('.qa-toggle')?.textContent.includes('FPS'),
        )
        assert(delayed >= 1)
        const badge = page.locator('.qa-toggle')
        await page.evaluate(() => {
          window.testFrame = document.querySelector('#stage .pane:not([inert]) iframe')
        })
        const box = await badge.boundingBox()
        assert(box && box.height >= 44 && box.x >= 0 && box.x + box.width <= portrait.width)
        await badge.tap()
        const sheet = page.locator('#device-check[open]')
        await sheet.waitFor()
        const check = async () => {
          const valid = await sheet.evaluate((el) => {
            const r = el.getBoundingClientRect()
            return (
              [...el.querySelectorAll('dd')].every((d) => d.offsetHeight < 35) &&
              r.left >= -1 &&
              r.right <= innerWidth + 1 &&
              r.top >= -1 &&
              r.bottom <= innerHeight + 1 &&
              el.scrollWidth <= el.clientWidth + 1 &&
              document.documentElement.scrollWidth <= innerWidth + 1
            )
          })
          assert(valid, 'device panel outside the viewport')
        }
        await check()
        await shots('portrait')
        await page.setViewportSize({ width: portrait.height, height: portrait.width })
        await page.waitForFunction(
          () =>
            innerWidth > innerHeight &&
            document
              .querySelector('#device-check p')
              ?.textContent.includes(innerWidth + ' × ' + innerHeight),
        )
        await check()
        await shots('landscape')
        const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.qa-save').tap()])
        const sample = JSON.parse(await readFile(await file.path(), 'utf8'))
        assert.equal(sample.schema, 'flipplay.device.v1')
        assert(
          sample.frames > 0 &&
            sample.fps > 0 &&
            sample.firstDrawMs >= 0 &&
            sample.firstDrawMs !== null &&
            sample.readyMs >= 150 &&
            sample.frameP95Ms > 0 &&
            sample.frameP99Ms >= sample.frameP95Ms,
        )
        assert(sample.viewports.length >= 2)
        assert(!/cookie|token|email|password|session/i.test(JSON.stringify(sample)))
        await sheet.getByRole('button', { name: '关闭' }).tap()
        await page.waitForFunction(() => !document.querySelector('#device-check').open)
        await context.setOffline(true)
        await page.locator('.network-notice:not([hidden])').waitFor()
        await context.setOffline(false)
        await page.getByText('连接已恢复').waitFor()
        await page.setViewportSize({ width: 320, height: 640 })
        await page.waitForFunction(() => innerWidth === 320)
        assert(
          await page.evaluate(
            () =>
              window.testFrame?.isConnected && document.documentElement.scrollWidth <= innerWidth + 1,
          ),
        )
        assert.deepEqual(errors, [])
        cases.push({ engine: name, version: browser.version(), simulated: true, delayMs: 180, sample })
        console.log('PASS', name, 'touch, first draw, export, rotation, network restore')
      } catch (e) {
        await shots('failed').catch(() => {})
        console.error(name, errors)
        throw e
      }
    } finally {
      await browser.close()
    }
  }
  return cases
}
