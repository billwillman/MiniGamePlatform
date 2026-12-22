import { test, expect, admin, player } from '../../../../Common/Tools/p1-test'
import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync, zipSync } from 'fflate'

const ready = (page: Page) => expect(page.locator('#stage')).toHaveAttribute('data-state', 'demo')
const search = async (page: Page, text: string) => {
  const field = page.locator('#find-game')
  await field.fill(text)
  await field.press('Enter')
  await expect(page.locator('#directory')).not.toHaveAttribute('aria-busy', 'true')
}
test('连续搜索丢弃迟到请求，加载失败可重试，筛选不影响当前游戏', async ({ site, page }) => {
  expect(site).toBeDefined()
  await page.goto(player + '/?game=canvas-2d')
  await ready(page)
  await page.locator('#play').click()
  const active = page.frames().find((f) => f.url().includes('/games/canvas-2d/'))
  let bad = true
  await page.route('**/catalog.json?*', async (route) => {
    const params = new URL(route.request().url()).searchParams
    if (params.get('q') === 'webgl') await new Promise((resolve) => setTimeout(resolve, 800))
    if (bad && params.get('q') === 'rhythm') {
      bad = false
      return route.fulfill({ status: 503, body: '{}' })
    }
    await route.continue().catch(() => {})
  })
  await page.locator('#find-game').fill('webgl')
  await page.waitForTimeout(350)
  await search(page, 'rhythm')
  await expect(page.locator('#retry-page')).toBeVisible()
  await page.locator('#retry-page').click()
  await expect(page.locator('.tile')).toHaveCount(1)
  await expect(page.locator('.tile')).toHaveText('节拍脉冲')
  await page.waitForTimeout(850)
  await expect(page.locator('.tile')).toHaveText('节拍脉冲')
  await search(page, '不匹配的游戏')
  await expect(page.locator('.empty')).toContainText('未找到')
  await page.locator('#clear-game').click()
  await expect(page.locator('.tile')).toHaveCount(3)
  await expect(page.locator('#stage')).toHaveAttribute('data-state', 'play')
  expect(page.frames().includes(active!)).toBe(true)
})

test('多页真实发布样例，跨页、深链接、手机搜索和异步撤回', async ({ site, request, browser, page }) => {
  test.setTimeout(95000)
  const root = admin + '/api/v1/admin'
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  const records: { id: string; revision: number; snapshot: string }[] = []
  const decide = (rec: (typeof records)[number], action: string) =>
    request.post(root + '/games/' + rec.id + '/decision', {
      headers,
      data: { snapshot: rec.snapshot, revision: rec.revision, action, reviewed: true },
    })
  const bases = await Promise.all(
    ['canvas-2d', 'webgl', 'rhythm'].map(async (name) =>
      unzipSync(await readFile('Server/dist/samples/' + name + '.zip')),
    ),
  )
  const label = (i: number) => '巡游 · ' + String(i).padStart(2, '0')
  try {
    for (let i = 1; i <= 54; i++) {
      const files = bases[(i - 1) % 3]
      const data = JSON.parse(Buffer.from(files['game.json']).toString())
      const manifest = { ...data, id: 'tour-' + i, title: label(i) }
      const buffer = Buffer.from(
        zipSync({ ...files, 'game.json': Buffer.from(JSON.stringify(manifest)) }),
      )
      const added = await request.post(root + '/uploads', {
        headers: { ...headers, 'Content-Type': 'application/zip' },
        data: buffer,
      })
      expect(added.ok()).toBe(true)
      const rec = await added.json()
      const live = await decide(rec, 'publish')
      expect(live.status()).toBe(200)
      records.push({ ...rec, revision: rec.revision + 1 })
    }
    const all = new Set<string>()
    let cursor = ''
    const sizes: number[] = []
    do {
      const response = await request.get(player + '/catalog.json' + (cursor ? '?cursor=' + cursor : ''))
      const body = await response.json()
      sizes.push(body.games.length)
      for (const { manifest } of body.games) all.add(manifest.id)
      cursor = body.directory.next
    } while (cursor)
    expect(sizes).toEqual([24, 24, 9])
    expect(all.size).toBe(57)
    const head = await (await request.get(player + '/api/v1/player/feed?head=1&limit=24')).json()
    expect(head.ids).toHaveLength(24)
    expect(head.cursor).toBeNull()
    const mobile = await browser.newPage({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 320, height: 568 },
    })
    mobile.setDefaultTimeout(8000)
    await mobile.goto(player + '/?game=tour-54')
    await ready(mobile)
    await expect(mobile.locator('#title')).toHaveText(label(54))
    await mobile.locator('#favorite').tap()
    await mobile.locator('[data-filter=saved]').tap()
    await mobile.locator('#library').tap()
    await expect(mobile.locator('.tile')).toHaveText(label(54))
    await mobile.locator('#dismiss').tap()
    await mobile.locator('[data-filter=all]').tap()
    await mobile.locator('#library').tap()
    await search(mobile, '巡游')
    await expect(mobile.locator('.tile')).toHaveCount(24)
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
      await mobile.setViewportSize({ width, height })
      for (const selector of ['#find-game', '#after-page', '#dismiss', '#preload']) {
        await expect(mobile.locator(selector)).toBeInViewport({ ratio: 1 })
      }
      expect(
        await mobile
          .locator('#library-sheet')
          .evaluate(
            (el) => el.scrollWidth <= el.clientWidth && el.querySelector('#games')!.clientHeight > 60,
          ),
      ).toBe(true)
      expect(
        await mobile.locator('.tile').evaluateAll((tiles) => {
          const rects = tiles.map((n) => n.getBoundingClientRect())
          return rects.every(
            (r, i) =>
              r.height >= 85 &&
              !rects
                .slice(i + 1)
                .some(
                  (s) => r.left < s.right && r.right > s.left && r.bottom > s.top && r.top < s.bottom,
                ),
          )
        }),
      ).toBe(true)
      if (process.env.P4_CAPTURE === '1' && [390, 568].includes(width)) {
        await mobile.waitForTimeout(350)
        await mobile.screenshot({ path: 'docs/assets/p4/library-' + width + '.png' })
      }
    }
    await mobile.locator('#after-page').tap()
    await expect(mobile.locator('.tile').first()).toHaveText(label(25))
    await mobile.locator('#after-page').tap()
    await expect(mobile.locator('.tile')).toHaveCount(6)
    await mobile.locator('#before-page').tap()
    await expect(mobile.locator('.tile').first()).toHaveText(label(25))
    await mobile.locator('.tile').first().tap()
    await expect(mobile.locator('#title')).toHaveText(label(25))
    await mobile.close()

    await page.goto(player + '/?game=tour-24')
    await ready(page)
    await search(page, '巡游')
    await expect(page.locator('.tile')).toHaveCount(24)
    await page.locator('#next').click()
    await expect(page.locator('#title')).toHaveText(label(25))
    if (process.env.P4_CAPTURE === '1') {
      await page.waitForTimeout(700)
      await page.screenshot({ path: 'docs/assets/p4/desktop.png' })
    }
    await page.locator('#prev').click()
    await expect(page.locator('#title')).toHaveText(label(24))
    const removed = records.pop()!
    expect((await decide(removed, 'unpublish')).status()).toBe(200)
    await page.locator('#after-page').click()
    await expect(page.locator('.browse-feedback')).toBeHidden()
    await expect(page.locator('#page-no')).toHaveText('1')
    await expect(page.locator('.social-toast')).toHaveText(/游戏库已更新/)
    await expect(page.locator('#title')).toHaveText(label(24))
    console.log('P4 releases', all.size, 'pages', sizes)
  } finally {
    await page.close()
    for (const rec of records) expect((await decide(rec, 'unpublish')).status()).toBe(200)
  }
})
