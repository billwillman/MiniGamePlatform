import { expect, test, player, mailCode } from '../../../../Common/Tools/p1-test'
import type { Page } from '@playwright/test'
const api = player + '/api/v1/player'
async function visit(page: Page, id: string) {
  await page.goto(player + '/?game=' + id)
  await expect(page.locator('#stage')).toHaveAttribute('data-state', 'demo')
  await expect(page.locator('#rank')).toBeVisible()
}
test('手机触控和横竖屏长榜，游客练习与放弃不产生上榜或存档请求', async ({ browser, site }) => {
  expect(site).toBeDefined()
  const p = await browser.newPage({
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
  })
  try {
    const writes: string[] = []
    p.on('request', (r) => {
      if (r.method() === 'POST' && /leaderboards|saves|runs/.test(r.url())) writes.push(r.url())
    })
    await visit(p, 'webgl')
    let mock = true
    await p.route('**/leaderboards/webgl?*', (route) =>
      mock
        ? route.fulfill({
            json: {
              version: 1,
              best: null,
              entries: Array.from({ length: 20 }, (_, i) => ({
                name: '玩家 ' + (100000 + i),
                score: 12 - Math.floor(i / 2),
                mine: false,
              })),
            },
          })
        : route.continue(),
    )
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [844, 390],
      [568, 320],
    ]) {
      await p.setViewportSize({ width, height })
      const rank = p.locator('#rank')
      await expect(rank).toBeVisible()
      const box = await rank.boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
      const status = await p.locator('.stage-top .status').boundingBox()
      const score = await p.locator('.score').boundingBox()
      expect(score!.x).toBeGreaterThan(status!.x + status!.width)
      await rank.tap()
      await expect(p.locator('#board-list li')).toHaveCount(20)
      await p.locator('#board-list li').last().scrollIntoViewIfNeeded()
      await expect(p.locator('#board-list li').last()).toBeInViewport()
      if (width > height) await expect(p.locator('#board-game')).toBeInViewport()
      for (const selector of ['#board-close', '#board-login', '#board-start']) {
        const b = (await p.locator(selector).boundingBox())!
        expect(b.x).toBeGreaterThanOrEqual(0)
        expect(b.y).toBeGreaterThanOrEqual(0)
        expect(b.x + b.width).toBeLessThanOrEqual(width)
        expect(b.y + b.height).toBeLessThanOrEqual(height)
        expect(b.height).toBeGreaterThanOrEqual(44)
      }
      expect(await p.locator('.board-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(
        true,
      )
      await p.locator('#board-close').tap()
    }
    mock = false
    for (const id of ['webgl', 'canvas-2d', 'rhythm']) {
      if (id !== 'webgl') await visit(p, id)
      await p.locator('#rank').tap()
      await expect(p.locator('#board-start')).toHaveText('游客练习')
      await p.locator('#board-start').tap()
      await expect(p.locator('#mode')).toHaveText(/练习 \d+s/)
      await p.locator('#touch').tap()
      await p.locator('#exit').tap()
      await expect(p.locator('#stage')).toHaveAttribute('data-state', 'demo')
    }
    await p.locator('#rank').tap()
    await p.locator('#board-login').tap()
    await expect(p.locator('.social-dialog')).toBeVisible()
    expect(writes).toEqual([])
  } finally {
    await p.close()
  }
})

test('登录挑战从零开始，暂停保留计时，断线重提同局，普通云存档与最近玩过保持原样', async ({
  page,
  site,
}) => {
  test.setTimeout(70000)
  const { file, id } = await (
    await page.request.post(api + '/code', { data: { email: 'p7-timer@example.test' } })
  ).json()
  expect(
    (
      await page.request.post(api + '/login', { data: { id, code: await mailCode(site.keyFile, file) } })
    ).ok(),
  ).toBe(true)
  const path = api + '/games/webgl'
  const snapshot = (await (await page.request.get(player + '/catalog.json?ids=webgl')).json()).games[0]
    .snapshot
  const run = (await (await page.request.post(path + '/runs', { data: { snapshot } })).json()).id
  const data = JSON.stringify({ race: [1, 0, 0, 42, 0] })
  expect(
    (
      await page.request.post(path + '/saves/auto', { data: { run, revision: 0, score: 42, data } })
    ).ok(),
  ).toBe(true)
  const saved = async () => (await page.request.get(path + '/saves/auto')).json()
  const recent = async () => (await page.request.get(api + '/recent')).json()
  const before = await saved(),
    history = await recent()
  await visit(page, 'webgl')
  await expect(page.locator('#play')).toContainText('继续游戏')
  const attempts: string[] = []
  let starts = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/leaderboards/webgl/start')) starts++
  })
  await page.route('**/leaderboards/webgl/finish', async (route) => {
    attempts.push(route.request().postDataJSON().attempt)
    if (attempts.length === 1) {
      const reply = await route.fetch()
      expect(reply.status()).toBe(200)
      await route.abort('failed')
    } else await route.continue()
  })
  await page.locator('#rank').click()
  await expect(page.locator('#board-start')).toHaveText('开始挑战')
  await page.locator('#board-start').dblclick()
  await expect(page.locator('#mode')).toHaveText('挑战 20s')
  await expect(page.locator('#score')).toHaveText('0')
  await page.locator('#guide').click()
  await page.waitForTimeout(150)
  const paused = await page.locator('#mode').textContent()
  await page.waitForTimeout(1300)
  expect(await page.locator('#mode').textContent()).toBe(paused)
  await page.locator('#close').click()
  await expect(page.locator('#board-start')).toHaveText('重试提交', { timeout: 45000 })
  expect(starts).toBe(1)
  await page.locator('#board-start').click()
  await expect(page.locator('#board-start')).toHaveText('再次挑战')
  expect(attempts).toHaveLength(2)
  expect(attempts[0]).toEqual(attempts[1])
  await expect(page.locator('#board-list li.mine')).toHaveCount(1)
  const score = Number(await page.locator('#board-list li.mine strong').innerText())
  expect(score).toBeLessThanOrEqual(12)
  expect(score).toBeGreaterThanOrEqual(0)
  await expect(page.locator('#board-result')).toHaveText('本局 ' + score + ' 分')
  if (test.info().project.name === 'p8') {
    await expect(page.locator('#board-earned')).toContainText('初登赛场')
    await page.locator('#board-career').click()
    await expect(page.locator('#career-rounds')).toHaveText('1')
    await expect(page.locator('[data-badge=first]')).toContainText('已解锁')
    await page.keyboard.press('Escape')
    await expect(page.locator('#board')).toBeVisible()
  }
  expect(await saved()).toEqual(before)
  expect(await recent()).toEqual(history)
  await page.locator('#board-close').click()
  await page.locator('#play').click()
  await expect(page.locator('#score')).toHaveText('42')
  await page.locator('#play').click()
})
