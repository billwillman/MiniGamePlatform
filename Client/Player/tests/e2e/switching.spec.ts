import { expect, test } from '@playwright/test'

test('100 次切换后仅有一个游戏实例 @stress', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await page.waitForSelector('[data-state=demo]')
  const session = await page.context().newCDPSession(page)
  for (let i = 1; i <= 100; i++) {
    await page.keyboard.press('ArrowDown')
    await page.waitForSelector('[data-state=demo]', { timeout: 8000 })
    await expect(page.locator('iframe')).toHaveCount(1)
    if (i % 10 === 0) {
      await expect(page.locator('.pane')).toHaveCount(1)
      await session.send('HeapProfiler.collectGarbage')
      const heap = await session.send('Runtime.getHeapUsage')
      const dom = await session.send('Memory.getDOMCounters')
      console.log({
        switches: i,
        hostHeapKiB: Math.round(heap.usedSize / 1024),
        documents: dom.documents,
        nodes: dom.nodes,
      })
    }
  }
  expect(page.frames()).toHaveLength(2)
  await expect(page.locator('#title')).toHaveText('霓虹疾驰')
  expect(errors).toEqual([])
})
