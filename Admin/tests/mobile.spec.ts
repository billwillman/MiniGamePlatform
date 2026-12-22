import { test, expect, fixture, player, admin } from '../../Common/Tools/p1-test'
import type { Page } from '@playwright/test'

const screens = [
  [320, 568],
  [375, 812],
  [390, 844],
  [430, 932],
  [568, 320],
  [667, 375],
  [844, 390],
  [932, 430],
]
async function resize(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.evaluate(async () => {
    const root = document.documentElement
    const wide = window.innerWidth > 800 && window.innerHeight < 500
    root.style.setProperty('--left', wide ? '46px' : '14px')
    root.style.setProperty('--right', wide ? '24px' : '14px')
    root.style.setProperty('--safeTop', window.innerHeight > 800 ? '40px' : '0px')
    root.style.setProperty('--top', window.innerHeight > 800 ? '40px' : '0px')
    root.style.setProperty('--safeBottom', window.innerHeight > 700 ? '34px' : '0px')
    root.style.setProperty('--bottom', window.innerHeight > 700 ? '34px' : '0px')
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
}
async function visible(page: Page, selector: string) {
  const rects = await page
    .locator(selector)
    .evaluateAll((items) => items.map((n) => n.getBoundingClientRect().toJSON()))
  const { width, height } = page.viewportSize()!
  for (const r of rects) {
    expect(r.width, selector).toBeGreaterThan(0)
    expect(r.left, selector).toBeGreaterThanOrEqual(0)
    expect(r.right, selector).toBeLessThanOrEqual(width + 0.5)
    expect(r.top, selector).toBeGreaterThanOrEqual(0)
    expect(r.bottom, selector).toBeLessThanOrEqual(height + 0.5)
  }
}
test('手机玩家页列表换游与转屏保持当局', async ({ site, browser }) => {
  expect(site).toBeDefined()
  const p = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  await p.goto(player)
  await expect(p.locator('#stage')).toHaveAttribute('data-state', 'demo')
  for (const [w, h] of screens) {
    await resize(p, w, h)
    await visible(p, '#sound,#favorite,#play,#library,.score')
    expect(await p.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(h + 1)
  }
  await p.locator('#library').tap()
  await p.locator('#library-sheet .tile').filter({ hasText: '节拍脉冲' }).tap()
  await expect(p.locator('#title')).toHaveText('节拍脉冲')
  await expect(p.locator('#stage')).toHaveAttribute('data-state', 'demo')
  await p.locator('#play').tap()
  const original = p.frames()[1]
  await resize(p, 390, 844)
  await expect(p.locator('#stage')).toHaveAttribute('data-state', 'play')
  expect(p.frames()[1]).toBe(original)
  await visible(p, '#exit')
  await p.locator('#exit').tap()
  await expect(p.locator('#stage')).toHaveAttribute('data-state', 'demo')
  await p.close()
})
test('手机后台解锁、上传、切横屏预览与退出', async ({ site, browser }) => {
  const p = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 320, height: 568 },
  })
  await p.goto(admin)
  await p.locator('#lock').tap()
  await p.locator('input[type=file]').setInputFiles(site.keyFile)
  await expect(p.locator('#lock')).toContainText('锁定管理')
  await p.locator('#upload').tap()
  await p
    .locator('input[type=file]')
    .setInputFiles({ name: 'sample.zip', mimeType: 'application/zip', buffer: await fixture('mobile') })
  await resize(p, 568, 320)
  await visible(p, '#actions button,.picker')
  await p.getByText('上传并校验').tap()
  await expect(p.locator('.intro h2')).toHaveText('mobile v1')
  await resize(p, 320, 568)
  await p.locator('.row .accent').scrollIntoViewIfNeeded()
  await visible(p, '.row .accent')
  await p.locator('.controls button').first().tap()
  await expect(p.getByText('接管游玩')).toBeEnabled()
  for (const [w, h] of screens) {
    await resize(p, w, h)
    await visible(p, '#close,#actions button,.stage iframe')
    expect(
      await p.locator('dialog').evaluate((n) => n.scrollHeight - n.clientHeight),
    ).toBeLessThanOrEqual(1)
  }
  await p.getByText('接管游玩').tap()
  await resize(p, 375, 812)
  await p.getByText('退出预览').tap()
  await expect(p.locator('iframe')).toHaveCount(0)
  await p.close()
})
