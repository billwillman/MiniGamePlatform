import { test, expect, player, mailCode } from '../../../../Common/Tools/p1-test'
test('手机战绩按需读取、失败重试、长列表滚动、转屏和返回原面板', async ({ browser, site }) => {
  const p = await browser.newPage({
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
  })
  try {
    const api = player + '/api/v1/player'
    const { id, file } = await (
      await p.request.post(api + '/code', { data: { email: 'career-mobile@example.test' } })
    ).json()
    expect(
      (
        await p.request.post(api + '/login', { data: { id, code: await mailCode(site.keyFile, file) } })
      ).ok(),
    ).toBe(true)
    let calls = 0
    await p.route('**/player/career', (route) => {
      calls++
      if (calls === 1) return route.fulfill({ status: 503, json: { error: '服务繁忙' } })
      if (calls === 2) return route.continue()
      return route.fulfill({
        json: {
          version: 1,
          totals: { games: 13, rounds: 26, perfects: 2, halves: 10 },
          records: Array.from({ length: 12 }, (_, i) => ({
            title: i === 0 ? '超长标题'.repeat(20) : '测试游戏' + i,
            version: 1,
            current: i !== 1,
            rounds: 2,
            best: 7,
            latest: 3,
            maxScore: 12,
          })),
        },
      })
    })
    await p.goto(player + '/?game=webgl')
    await p.locator('#stage[data-state=demo]').waitFor()
    await p.locator('#account').tap()
    expect(calls).toBe(0)
    await p.locator('.career-entry').tap()
    await expect(p.locator('#career-state')).toContainText('服务繁忙')
    await p.locator('#career-retry').tap()
    await expect(p.locator('#career-rounds')).toHaveText('0')
    await p.locator('[aria-controls=career-history]').tap()
    await expect(p.locator('#career-scope')).toContainText('还没有战绩')
    await p.locator('#career-close').tap()
    await expect(p.locator('.social-dialog')).toBeVisible()
    await p.locator('.career-entry').tap()
    await expect(p.locator('#career-rounds')).toHaveText('26')
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [568, 320],
      [844, 390],
    ]) {
      await p.setViewportSize({ width, height })
      for (const [tab, row] of [
        ['medals', '#career-medals article'],
        ['history', '#career-list li'],
      ]) {
        await p.locator('[aria-controls=career-' + tab + ']').tap()
        await p.locator(row).last().scrollIntoViewIfNeeded()
        await expect(p.locator(row).last()).toBeInViewport()
        await expect(p.locator('#career-close')).toBeInViewport()
        await expect(p.locator('.career-hero')).toBeInViewport()
        expect(
          await p.locator('.career-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        ).toBe(true)
      }
    }
    expect(calls).toBe(3)
    await p.locator('#career-close').tap()
    await p.locator('.social-dialog .circle').tap()
    await p.locator('#rank').tap()
    await p.locator('#board-career').tap()
    await expect(p.locator('#career-medals .earned')).toHaveCount(5)
    await p.locator('#career-close').tap()
    await expect(p.locator('#board')).toBeVisible()
  } finally {
    await p.close()
  }
})
