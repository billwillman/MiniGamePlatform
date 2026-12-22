import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium, webkit } from '@playwright/test'

export async function testViews({ origin, a, b, c }) {
  const dir = process.argv.includes('--p27') ? 'test-results/p27/rooms' : 'test-results/p19/rooms'
  await mkdir(dir, { recursive: true })
  const chrome = await chromium.launch()
  const apple = await webkit.launch()
  const errors = []
  const pages = []
  async function device(browser, user, width, height, lang = 'zh-CN') {
    const ctx = await browser.newContext({
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 1,
      viewport: { width, height },
    })
    if (user) {
      const [name, value] = user.cookie.split('=')
      await ctx.addCookies([{ name, value, url: origin, httpOnly: true, sameSite: 'Strict' }])
    }
    const p = await ctx.newPage()
    pages.push(p)
    p.setDefaultTimeout(7500)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(origin + '/?lang=' + lang)
    await p.tap('#discover')
    await p.waitForSelector('.cp-game')
    return p
  }
  const snap = async (p, name) => {
    await p.waitForTimeout(270)
    await p.screenshot({ path: dir + '/' + name + '.png' })
    const issues = await p.evaluate(() => {
      const result = []
      for (const el of [
        document.documentElement,
        ...document.querySelectorAll(
          'dialog[open],.orbit-panel,.orbit-board,.orbit-info,.orbit-controls,.orbit-game,.orbit-join,.orbit-entry',
        ),
      ]) {
        if (el.scrollWidth > el.clientWidth + 2)
          result.push([el.className, el.scrollWidth, el.clientWidth])
      }
      const me = document.querySelector('.orbit-me')
      if (me && me.getBoundingClientRect().height > 22) result.push('player tag wrapped')
      const board = document.querySelector('.orbit-board')
      if (board) {
        const rect = board.getBoundingClientRect(),
          dialog = document.querySelector('.social-body').getBoundingClientRect()
        if (rect.top < dialog.top - 1 || rect.bottom > dialog.bottom + 1 || rect.bottom > innerHeight)
          result.push(['board clipped', rect.top, rect.bottom, dialog.top, dialog.bottom])
        const controls = document.querySelector('.orbit-controls').getBoundingClientRect()
        if (controls.bottom > dialog.bottom + 1 || controls.bottom > innerHeight)
          result.push(['controls clipped', controls.bottom, dialog.bottom])
        if (document.querySelectorAll('.orbit-column').length !== 7) result.push('columns')
      }
      return result
    })
    assert.deepEqual(issues, [], name + ' ' + JSON.stringify(issues))
  }
  const rev = (p, n) => p.waitForSelector('.orbit-panel[data-revision="' + n + '"]')
  const tap = (p, col) => p.tap('.orbit-column[data-col="' + col + '"]:enabled')
  try {
    const one = await device(chrome, a, 390, 844)
    await snap(one, 'discover')
    await one.tap('#multiplayer')
    await one.waitForSelector('#create-room')
    await snap(one, 'lobby')
    const two = await device(apple, b, 320, 568, 'en')
    await two.tap('#multiplayer')
    await two.waitForSelector('#join-room')
    await snap(two, 'lobby-en')
    const third = await device(chrome, c, 844, 390)
    await third.tap('#multiplayer')
    await third.waitForSelector('#watch-room')
    await one.tap('#create-room')
    await rev(one, 1)
    await snap(one, 'waiting')
    const code = await one.locator('.orbit-code').evaluate((el) => el.lastChild.textContent)
    assert.equal(code.length, 8)
    await two.fill('#room-code', code.toLowerCase())
    await two.tap('#join-room')
    await Promise.all([rev(one, 2), rev(two, 2)])
    await third.fill('#room-code', code)
    await third.tap('#watch-room')
    await rev(third, 2)
    assert.equal(await third.locator('.orbit-column:enabled').count(), 0)
    await tap(one, 1)
    await rev(two, 3)
    await tap(two, 5)
    await rev(one, 4)
    await two.context().setOffline(true)
    await tap(one, 2)
    await rev(third, 5)
    await two.context().setOffline(false)
    await rev(two, 5)
    await snap(two, 'webkit-en')
    await tap(two, 1)
    await rev(one, 6)
    await tap(one, 3)
    await rev(two, 7)
    await tap(two, 2)
    await rev(one, 8)
    await rev(third, 8)
    await snap(one, 'playing')
    await snap(third, 'spectator')
    await one.reload()
    await one.tap('#discover')
    await one.tap('#multiplayer')
    await rev(one, 8)
    assert.equal(await one.locator('.orbit-column .side-1').count(), 3)
    await one.setViewportSize({ width: 667, height: 375 })
    await snap(one, 'reconnected')
    await one.setViewportSize({ width: 1280, height: 800 })
    await snap(one, 'desktop')
    await one.setViewportSize({ width: 360, height: 640 })
    await snap(one, 'compact')
    await tap(one, 3)
    await rev(two, 9)
    await tap(two, 5)
    await rev(one, 10)
    await tap(one, 4)
    await Promise.all([rev(one, 11), rev(two, 11), rev(third, 11)])
    assert.equal(await one.locator('.orbit-won').count(), 4)
    assert.match(await one.locator('.orbit-status').innerText(), /赢/)
    await one.setViewportSize({ width: 390, height: 844 })
    await snap(one, 'winner')
    await one.tap('.orbit-controls button')
    await one.tap('#quick-match')
    await rev(one, 1)
    await two.tap('.orbit-controls button')
    await two.tap('#quick-match')
    await rev(one, 2)
    await one.tap('.orbit-controls button')
    await one.tap('.orbit-danger:not(.orbit-seconds)')
    await rev(two, 3)
    assert.match(await two.locator('.orbit-status').innerText(), /Victory/)
    await third.tap('.orbit-controls button')
    await third.tap('#create-room')
    await rev(third, 1)
    await third.tap('.orbit-controls button')
    await rev(third, 2)
    assert.equal(await third.locator('.orbit-column:enabled').count(), 0)
    const guest = await device(chrome, null, 360, 780)
    await guest.tap('#multiplayer')
    await guest.tap('.orbit .social-primary')
    await guest.waitForSelector('input[type=email]')
    assert.deepEqual(errors, [])
    console.log(
      'PASS P19 Chromium + WebKit touch, offline resume, reload, observer, match, cancel and resign',
    )
  } catch (e) {
    for (const [i, p] of pages.entries())
      await p.screenshot({ path: dir + '/failure-' + i + '.png' }).catch(() => {})
    throw e
  } finally {
    await Promise.all([chrome.close(), apple.close()])
  }
}
