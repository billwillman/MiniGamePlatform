import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
export async function benchmark(engine, site, phase, folder, duration, results) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 3,
      locale: 'zh-CN',
      reducedMotion: 'reduce',
      acceptDownloads: true,
    })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(site + '/?game=webgl&qa=1')
    await page.waitForSelector('#stage[data-state=demo]')
    await page.locator('#play').tap()
    await page.waitForFunction(() => document.querySelector('.qa-toggle')?.textContent.includes('FPS'))
    const game = page.frames().find((f) => f.url().includes('/games/webgl/'))
    for (let i = 0; i < duration; i += 2) {
      await page.waitForTimeout(2000)
      await page.touchscreen.tap(i % 4 ? 155 : 242, 385)
    }
    const canvases = await game.evaluate(() =>
      [...document.querySelectorAll('canvas')].map((node) => ({
        width: node.width,
        height: node.height,
        renderer: node.dataset.renderer,
        quality: node.dataset.quality,
        scaling: getComputedStyle(node).imageRendering,
      })),
    )
    const label = engine.name() + '-' + phase
    const image = await page.screenshot({ scale: 'css', path: folder + '/' + label + '.png' })
    const visible = await page.evaluate(async (raw) => {
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))], { type: 'image/png' }),
      )
      const c = document.createElement('canvas'),
        ctx = c.getContext('2d')
      ctx.drawImage(bitmap, 0, 0, 60, 100)
      bitmap.close()
      const p = ctx.getImageData(0, 20, 60, 26).data
      let n = 0
      for (let j = 0; j < p.length; j += 4) if (p[j] > 140 && p[j] > p[j + 1] * 1.3) n++
      return n
    }, image.toString('base64'))
    assert(visible > 50, 'Race background missing in ' + label)
    await page.locator('.qa-toggle').tap()
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.qa-save').tap()])
    const sample = JSON.parse(await readFile(await file.path(), 'utf8'))
    assert.equal(sample.pixelRatio, 3)
    assert.equal(sample.renderer, 'webgl2')
    assert.equal(sample.viewport, '393 × 852')
    assert(sample.seconds >= duration - 1 && sample.frames > 0)
    assert.deepEqual(errors, [])
    if (phase === 'p39') assert(canvases[1].height < canvases[0].height)
    if (phase === 'p50') {
      assert.equal(canvases[1].height, 1)
      assert.equal(canvases[0].renderer, 'webgl2')
    }
    results.push({
      phase,
      engine: engine.name(),
      version: browser.version(),
      simulated: true,
      canvases,
      visible,
      sample,
    })
    console.log(label, sample.seconds, sample.fps, sample.frameP99Ms)
  } finally {
    await browser.close()
  }
}
