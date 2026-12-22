import { test, expect, admin, player, cdn, fixture } from '../../Common/Tools/p1-test'
import type { Page } from '@playwright/test'

test('后台上传两版，隔离预览、审核发布、回滚、下架及重启恢复', async ({ page, browser, site }) => {
  await page.goto(admin)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const confirm = async (name: string) => {
    await click(name)
    if (['p7', 'p8'].includes(test.info().project.name)) {
      await expect(page.locator('dialog')).toContainText('限时挑战 · 20 秒 · 满分 9')
      await expect(page.locator('dialog')).toContainText(
        name === '回滚' ? '恢复此版本' : name === '下架游戏' ? '停止接收' : '单独排名',
      )
    }
    if (name === '审核发布') await page.getByRole('checkbox').check()
    await click('确认' + name)
    await expect(page.locator('dialog')).not.toBeVisible()
  }
  await click('解锁管理')
  await page.locator('input[type=file]').setInputFiles(site.keyFile)
  await expect(page.locator('#lock')).toContainText('锁定管理')
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  const desktop = await browser.newPage()
  const source = (p: Page) => p.locator('iframe').getAttribute('src')
  const openVersion = async (p: Page, n: number) => {
    await p.goto(player + '/?game=night')
    await expect(p.locator('#title')).toHaveText('night v' + n)
    await expect(p.locator('#stage')).toHaveAttribute('data-state', 'demo')
    await p.locator('#play').click()
    await expect(p.locator('#stage')).toHaveAttribute('data-state', 'play')
  }
  for (const n of [1, 2]) {
    await click('上传游戏包')
    await page.locator('input[type=file]').setInputFiles({
      name: 'game.zip',
      mimeType: 'application/zip',
      buffer: await fixture('night', n),
    })
    await click('上传并校验')
    const row = page.locator('.row').filter({ hasText: '待审核' })
    await expect(row).toContainText('v' + n)
    await row.getByText('预览').click()
    await expect(page.locator('.stage iframe')).toHaveAttribute('sandbox', 'allow-scripts')
    expect((await source(page))?.startsWith(cdn + '/preview/')).toBe(true)
    await click('接管游玩')
    await expect(page.locator('#body')).toContainText('按住上升')
    await click('退出预览')
    await expect(page.locator('iframe')).toHaveCount(0)
    const catalog = await (await page.request.get(player + '/catalog.json')).text()
    expect(catalog).not.toContain('night v' + n)
    await confirm('审核发布')
    await expect(page.locator('.intro h2')).toHaveText('night v' + n)
    if (n === 1) await openVersion(desktop, 1)
  }
  const original = await source(desktop)
  await openVersion(mobile, 2)
  expect(await source(mobile)).not.toBe(original)
  await expect(desktop.locator('#stage')).toHaveAttribute('data-state', 'play')
  await expect(desktop.locator('#title')).toHaveText('night v1')
  await desktop.locator('#next').click()
  await expect(desktop.locator('#title')).not.toHaveText('night v1')
  await desktop.locator('#prev').click()
  await expect(desktop.locator('#title')).toHaveText('night v2')
  await expect(desktop.locator('#stage')).toHaveAttribute('data-state', 'demo')
  expect(await source(desktop)).toBe(await source(mobile))
  await page.setViewportSize({ width: 375, height: 812 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await confirm('回滚')
  await openVersion(mobile, 1)
  expect(await source(mobile)).toBe(original)
  await confirm('下架游戏')
  await expect(page.locator('.intro')).toContainText('已下架')
  expect((await page.request.get(original!)).status()).toBe(404)
  await desktop.close()
  await mobile.close()
  await page.close()
  await test.step('重启本机测试服务', () => site.restart())
  const fresh = await browser.newPage()
  await fresh.goto(admin)
  await expect(fresh.locator('.game')).toHaveCount(3)
  await fresh.locator('#lock').click()
  await fresh.locator('input[type=file]').setInputFiles(site.keyFile)
  await fresh.getByText('已下架', { exact: true }).first().click()
  await expect(fresh.locator('#games')).toContainText('night')
  await fresh.close()
})
test('弱网延迟及目录超时后可重试', async ({ page, site }) => {
  expect(site).toBeDefined()
  let calls = 0
  await page.route('**/catalog.json', async (route) => {
    const current = ++calls
    await new Promise((resolve) => setTimeout(resolve, current === 1 ? 6500 : 450))
    await route.continue().catch(() => {})
  })
  await page.goto(player)
  await expect(page.locator('#retry')).toBeVisible({ timeout: 8000 })
  await page.locator('#retry').click()
  await expect(page.locator('#stage')).toHaveAttribute('data-state', 'demo')
  expect(calls).toBe(2)
})
