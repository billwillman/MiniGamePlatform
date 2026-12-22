import type { Page } from '@playwright/test'
import { expect, test, player, admin, mailCode } from '../../../../Common/Tools/p1-test'
import type { Save } from '@mini/contracts'

const url = player + '/?game=canvas-2d'
const savePath = player + '/api/v1/player/games/canvas-2d/saves/auto'
async function progress(p: Page): Promise<Save> {
  const r = await p.request.get(savePath)
  expect(r.status()).toBe(200)
  return r.json()
}
async function login(p: Page, key: string, email: string) {
  await p.goto(url)
  await p.locator('#account').click()
  await p.getByPlaceholder('邮箱地址').fill(email)
  const challenge = p.waitForResponse((r) => r.url().endsWith('/player/code'))
  await p.getByText('获取验证码').click()
  const message = await (await challenge).json()
  expect(message.code).toBeUndefined()
  await p.locator('[autocomplete=one-time-code]').fill(await mailCode(key, message.file))
  await p.getByText('登录并同步').click()
  await expect(p.getByRole('button', { name: '我的账号' })).toBeVisible()
  await expect(p.locator('#stage')).toHaveAttribute('data-state', 'demo')
}
test('模拟手机登录保存，另一设备续玩，旧局提交冲突不覆盖', async ({ browser, site }) => {
  const phone = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 375, height: 812 },
  })
  const desktop = await browser.newPage()
  const email = 'sync@example.test'
  await login(phone, site.keyFile, email)
  await phone.waitForTimeout(1400)
  expect((await progress(phone)).revision).toBe(0)
  await phone.locator('#favorite').tap()
  await expect(phone.locator('#favorite')).toHaveAttribute('aria-pressed', 'true')
  await phone.locator('#play').tap()
  await phone.waitForTimeout(1150)
  await phone.locator('#exit').tap()
  await expect(phone.locator('#play span')).toHaveText('继续游戏')
  const saved = await progress(phone)
  expect(saved.revision).toBe(1)
  expect(JSON.parse(saved.data!).flight[0]).toBeGreaterThan(0)
  await login(desktop, site.keyFile, email)
  await expect(desktop.locator('#play span')).toHaveText('继续游戏')
  await expect(desktop.locator('#favorite')).toHaveAttribute('aria-pressed', 'true')
  await desktop.locator('#play').click()
  await phone.locator('#play').tap()
  await desktop.waitForTimeout(820)
  await desktop.locator('#play').click()
  await expect.poll(async () => (await progress(desktop)).revision).toBe(2)
  const newer = await progress(desktop)
  expect(JSON.parse(newer.data!).flight[0]).toBeGreaterThan(JSON.parse(saved.data!).flight[0])
  await phone.locator('#exit').tap()
  await expect(phone.locator('#cloud')).toContainText('冲突')
  expect(await progress(phone)).toEqual(newer)
  await phone.locator('#account').tap()
  await phone.getByText('退出登录').tap()
  await expect(phone.locator('#account')).toHaveAttribute('aria-label', '登录')
  expect((await phone.request.get(savePath)).status()).toBe(401)
  await expect(phone.locator('#favorite')).toHaveAttribute('aria-pressed', 'false')
  await phone.close()
  await desktop.close()
})
test('窄屏互动与举报、后台审核、推荐置顶及请求失败降级', async ({ site, browser }) => {
  const m = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 320, height: 568 },
  })
  const ops = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 375, height: 812 },
  })
  await login(m, site.keyFile, 'comment@example.test')
  await m.locator('#like').tap()
  await expect(m.locator('#like')).toHaveAttribute('aria-pressed', 'true')
  await m.locator('#talk').tap()
  await m.locator('textarea').fill('试试在光环前抬高机头。')
  await m.getByRole('button', { name: '发布', exact: true }).tap()
  await expect(m.locator('.replies article')).toHaveCount(1)
  await m.locator('.replies article button').tap()
  await expect(m.locator('.social-toast')).toContainText('已提交')
  await ops.goto(admin)
  await ops.locator('#lock').tap()
  await ops.locator('[type=file]').setInputFiles(site.keyFile)
  await ops.getByText('评论审核').tap()
  await expect(ops.locator('.review-list')).toContainText('1 人举报')
  await ops.getByText('隐藏评论').first().tap()
  await expect(ops.locator('.review-list')).toContainText('已隐藏')
  await ops.getByText('运营数据').tap()
  const rhythm = ops.locator('.stat-card').filter({ hasText: '节拍脉冲' })
  await rhythm.getByText('推荐置顶').tap()
  await expect(rhythm).toContainText('取消置顶')
  await m.goto(player)
  await expect(m.locator('#title')).toHaveText('节拍脉冲')
  await m.route('**/player/feed**', (r) => r.fulfill({ status: 503, body: '{}' }))
  await m.reload()
  await expect(m.locator('#title')).toHaveText('落日飞行')
  await m.locator('#talk').tap()
  await expect(m.locator('.replies')).toContainText('还没有评论')
  await rhythm.getByText('取消置顶').tap()
  await expect(rhythm).toContainText('推荐置顶')
  await ops.close()
  await m.close()
})
test('新增控件在横竖屏可点击，评论弹窗正常打开和关闭', async ({ site, browser }) => {
  expect(site).toBeDefined()
  const p = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 320, height: 568 },
  })
  await p.goto(url)
  await expect(p.locator('#account')).toBeVisible()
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
    for (const id of ['account', 'talk', 'like', 'favorite', 'play', 'library', 'sound']) {
      const button = p.locator('#' + id)
      await expect(button).toBeInViewport({ ratio: 1 })
      expect(
        await button.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        }),
      ).toBe(true)
    }
    await p.locator('#talk').tap()
    await expect(p.locator('.social-dialog .circle')).toBeInViewport({ ratio: 1 })
    await p.locator('.social-dialog .circle').tap()
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await p.close()
})
