import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

export async function verifyViews({
  browser,
  player,
  creator,
  admin,
  id,
  owner,
  a,
  key,
  p19 = false,
  p20 = false,
}) {
  const out = process.argv.includes('--p27')
    ? 'test-results/p27/integration'
    : p19
      ? 'test-results/p19/integration'
      : p20
        ? 'test-results/p20/integration'
        : 'docs/assets/p18'
  await mkdir(out, { recursive: true })
  const context = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
  })
  for (const [user, site] of [
    [a, player],
    [owner, creator],
  ]) {
    const [name, value] = user.cookie.split('=')
    await context.addCookies([{ name, value, url: site, httpOnly: true, sameSite: 'Strict' }])
  }
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('browser:', m.text().slice(0, 160))
  })
  const show = async (name) => {
    await page.waitForTimeout(260)
    await page.screenshot({ path: out + '/' + name + '.png' })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      name + ' overflow',
    )
  }
  const button = (label) => page.getByRole('button', { name: label, exact: true }).first()
  try {
    await page.goto(player + '/')
    await page.waitForSelector('#stage[data-state="demo"]')
    assert.equal(await page.locator('#title').textContent(), '节拍脉冲')
    await show('player')
    await page.click('#discover')
    await page.waitForSelector('.cp-game')
    await show('discover')
    await page.setViewportSize({ width: 320, height: 568 })
    await show('compact')
    await page.setViewportSize({ width: 844, height: 390 })
    await show('landscape')
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.click('#account')
    await button('偏好设置').click()
    await button('保存并刷新推荐').waitFor()
    await show('preferences')
    await page.goto(player + '/p/' + id)
    await page.waitForSelector('#pane[data-state="demo"]')
    assert.equal(await page.locator('h1').textContent(), '下一个版本')
    await button('开始游戏').click()
    await page.waitForSelector('#pane[data-state="play"]')
    await show('shared')
    await page.goto(player + '/g/' + id)
    await page.waitForSelector('#stage[data-state="demo"]')
    assert.equal(await page.locator('#title').textContent(), '首版')
    await page.goto(creator)
    await page.getByText('我的作品', { exact: true }).waitFor()
    await page.getByText('下一个版本', { exact: true }).first().waitFor()
    await show('creator')
    await page.goto(admin)
    await page.evaluate((value) => sessionStorage.setItem('flipplay.operator', value), key)
    await page.reload()
    await page.click('[data-view=creators]')
    await button('已开通').click()
    await button('冻结创作权限').waitFor()
    await show('creators')
    await page.click('[data-view=quality]')
    await page.waitForSelector('.stat-card')
    await show('quality')
    console.log('PASS mobile player, discovery, creator, admin, sharing, preferences')
    await page.goto(player + '/')
    await page.click('#discover')
    await button('离线游戏').click()
    await page.waitForURL(player + '/playback.html')
    for (let i = 0; i < 3; i++) {
      await button('保存离线').click()
      await page.locator('article').nth(i).getByRole('button', { name: '开玩' }).waitFor()
    }
    await show('offline')
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await context.setOffline(true)
    await page.goto(player + '/')
    await page.getByRole('button', { name: '开玩' }).nth(2).waitFor()
    assert.equal(await page.getByRole('button', { name: '开玩' }).count(), 3)
    for (let i = 0; i < 3; i++) {
      await page.locator('article').nth(i).getByRole('button', { name: '开玩' }).click()
      await page.waitForSelector('#pane[data-state="demo"]')
      await button('开始游戏').click()
      await page.waitForSelector('#pane[data-state="play"]')
      await page.tap('#pane')
      if (i === 0) await show('airplane')
      await button('返回列表').click()
      await button('清空离线游戏').waitFor()
    }
    await button('移除').click()
    await button('保存离线').waitFor()
    await button('清空离线游戏').click()
    await page.waitForFunction(
      () =>
        document.querySelectorAll('article').length === 3 &&
        !document.body.textContent.includes('清空离线游戏'),
    )
    assert.equal(
      await page.evaluate(async () => (await (await caches.open('flipplay-samples-v1')).keys()).length),
      0,
    )
    await context.setOffline(false)
    await context.clearCookies()
    await page.goto(player + '/')
    await page.click('#discover')
    await button('离线游戏').waitFor()
    assert.deepEqual(errors, [])
    console.log('PASS P17 Chromium offline navigation, 3 games running, remove and clear')
  } catch (e) {
    console.log('Page:', page.url(), (await page.locator('body').innerText()).slice(0, 420), errors)
    await page.screenshot({ path: 'test-results/p18-failure.png' })
    throw e
  } finally {
    await context.close()
  }
}
