import { chromium, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function checkReport(path, folder) {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({
        hasTouch: true,
        viewport: { width: 320, height: 568 },
        isMobile: true,
      })
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('request', (req) => {
        if (!req.url().startsWith('file:')) errors.push('unexpected network request')
      })
      await page.goto(pathToFileURL(path).href)
      for (const [width, height] of [
        [320, 568],
        [844, 390],
        [1280, 840],
      ]) {
        await page.setViewportSize({ width, height })
        await page.waitForFunction((w) => innerWidth === w, width, { timeout: 5000 })
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
        const toggle = page.locator('summary')
        await toggle.tap()
        assert.equal(await page.locator('details').getAttribute('open'), null)
        await toggle.tap()
        await page.locator('details[open]').waitFor()
        assert.equal(await page.locator('.items>div').count(), 12)
        await page.evaluate(() => scrollTo(0, 0))
        await page.waitForTimeout(250)
        await page.screenshot({
          path: join(folder, 'review-' + engine.name() + '-' + width + '.png'),
          fullPage: true,
          scale: 'css',
        })
      }
      assert.deepEqual(errors, [])
      console.log('PASS offline report', engine.name(), '320, 844, 1280')
    } finally {
      await browser.close()
    }
  }
}
