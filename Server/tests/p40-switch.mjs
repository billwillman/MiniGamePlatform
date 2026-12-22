import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium, webkit } from '@playwright/test'
import { temporary } from './p39-cluster.mjs'

// Runs only in the disposable browser contexts below. No probe is shipped to players.
function probes() {
  if (self !== top) return
  const data = (window.switchProbe = {
    closed: 0,
    voices: 0,
    tones: 0,
    down: 0,
    up: 0,
    closedWithSound: 0,
    peak: 0,
    maxFrames: 0,
    raf: [],
    game: [],
  })
  let previous
  function frame(t) {
    if (previous !== undefined && t > previous) data.raf.push(t - previous)
    previous = t
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  const send = MessagePort.prototype.postMessage,
    seen = new WeakSet()
  MessagePort.prototype.postMessage = function (...args) {
    const b = args[0]?.body
    if (b?.type === 'run' && !seen.has(this)) {
      seen.add(this)
      this.addEventListener('message', (e) => {
        const body = e.data?.body
        if (body?.type === 'frames' && Array.isArray(body.intervals)) data.game.push(...body.intervals)
      })
    }
    if (b?.type === 'dispose') {
      data.closed++
      if (data.voices) data.closedWithSound++
    }
    if (b?.type === 'input' && (b.phase === 'down' || b.phase === 'up')) data[b.phase]++
    return send.apply(this, args)
  }
  if (window.AudioContext) {
    const make = AudioContext.prototype.createOscillator
    AudioContext.prototype.createOscillator = function (...args) {
      const oscillator = make.apply(this, args)
      data.tones++
      data.voices++
      let active = true
      const disconnect = oscillator.disconnect
      oscillator.disconnect = function (...params) {
        if (active) {
          data.voices--
          active = false
        }
        return disconnect.apply(this, params)
      }
      return oscillator
    }
  }
  new MutationObserver(() => {
    const frames = [...document.querySelectorAll('.frames iframe')]
    data.peak = Math.max(data.peak, frames.filter((e) => !e.closest('.standby')).length)
    data.maxFrames = Math.max(data.maxFrames, frames.length)
  }).observe(document, { subtree: true, childList: true })
}
const out = 'test-results/p50/switch/'
await mkdir(out, { recursive: true })
const summary = { simulated: true, complete: false, runs: [] }
const save = () => writeFile(out + 'results.json', JSON.stringify(summary, null, 2))
const percentile = (xs, p) =>
  Number([...xs].sort((a, b) => a - b)[Math.ceil(p * xs.length) - 1]?.toFixed(2)) || null
function timings(xs, frameSamples = true) {
  const frames = xs.filter((x) => Number.isFinite(x) && x > 0)
  return {
    count: frames.length,
    ...(frameSamples && frames.length
      ? {
          sampleFps: Number(((frames.length * 1000) / frames.reduce((sum, v) => sum + v, 0)).toFixed(1)),
        }
      : {}),
    msP50: percentile(frames, 0.5),
    msP95: percentile(frames, 0.95),
    msP99: percentile(frames, 0.99),
    over50: frames.filter((x) => x > 50).length,
  }
}
await save()
await temporary(
  6550,
  async (app) => {
    for (const engine of [chromium, webkit]) {
      const name = engine.name(),
        browser = await engine.launch()
      const portrait = { width: 360, height: 740 },
        landscape = { width: 844, height: 390 }
      const ctx = await browser.newContext({
        viewport: portrait,
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
        locale: 'zh-CN',
      })
      await ctx.addInitScript(probes)
      const page = await ctx.newPage()
      const cdp = name === 'chromium' ? await ctx.newCDPSession(page) : undefined
      const rows = [],
        errors = []
      const run = { name, rows, errors, heaps: [], returnToCard: false }
      summary.runs.push(run)
      page.on('pageerror', (e) => errors.push(e.message))
      page.setDefaultTimeout(12500)
      const shot = (suffix) =>
        page.screenshot({ path: out + name + '-' + suffix + '.png', scale: 'css' })
      const title = () => page.locator('#title').textContent()
      const ready = async (last = '') => {
        await page.waitForFunction((last) => {
          return (
            document.querySelector('#stage').dataset.state === 'error' ||
            (document.querySelector('#stage').dataset.state === 'demo' &&
              document.querySelector('#title').textContent !== last)
          )
        }, last)
        if ((await page.locator('#stage').getAttribute('data-state')) === 'error')
          throw Error((await title()) + ' ' + (await page.locator('#reason').textContent()))
      }
      try {
        const site = app.origins[0]
        await page.goto(site + '/?qa=1')
        await ready()
        run.webAudio = await page.evaluate(() => typeof window.AudioContext === 'function')
        if (run.webAudio) {
          await page.locator('#sound').tap()
          assert.equal(await page.locator('#sound').getAttribute('aria-pressed'), 'true')
        } else assert(await page.locator('#sound').isDisabled())
        const visited = new Set()
        for (let i = 0; i <= 50; i++) {
          const started = performance.now()
          if (i > 0) {
            const last = await title()
            if (i % 10 === 5) {
              const { x, y, width, height } = await page.locator('#touch').boundingBox()
              await page.mouse.move(x + width / 2, y + height * 0.65)
              await page.mouse.down()
              await page.mouse.move(x + width / 2, y + height * 0.35, { steps: 4 })
              await page.mouse.up()
            } else await page.keyboard.press('ArrowDown')
            await ready(last)
          }
          const readyMs = Math.round(performance.now() - started)
          const item = await page.evaluate(() => {
            const iframes = [...document.querySelectorAll('.frames .pane:not(.standby) iframe')]
            return {
              title: document.querySelector('#title').textContent,
              src: iframes[0]?.src,
              active: iframes.length,
              disposed: window.switchProbe.closed,
              load: document.querySelector('#stage').dataset.load,
            }
          })
          assert.equal(item.active, 1)
          assert(!visited.has(item.title), 'Repeated game ' + item.title)
          visited.add(item.title)
          assert.equal(item.disposed >= i, true)
          const heavy = /moonhop|pulse/.test(item.src)
          rows.push({ index: i, readyMs: i ? readyMs : null, ...item, heavy })
          if (i === 15 || i === 38) await page.setViewportSize(i === 15 ? landscape : portrait)
          await page.waitForTimeout(heavy ? 650 : 210)
          if (heavy && (await page.locator('#graphics').isVisible())) {
            assert(await page.locator('#stage').getAttribute('data-renderer'))
          }
          if (i === 1 || i === 25 || i === 50 || heavy) await shot(String(i))
          if (i % 5 === 0 || heavy) {
            const before = await page.evaluate(() => window.switchProbe.down)
            await page.tap('#touch')
            await page.waitForSelector('#stage[data-state=play]')
            await page.tap('#touch')
            await page.waitForFunction(
              (before) =>
                window.switchProbe.down > before && window.switchProbe.down === window.switchProbe.up,
              before,
            )
            await page.waitForTimeout(heavy ? 400 : 600)
            if (item.src.includes('rhythm')) {
              // First beat starts 1.08 s into play. Tap across the hit window,
              // then leave while the oscillator is still connected.
              for (let j = 0; j < 4; j++) {
                await page.waitForTimeout(110)
                await page.tap('#touch')
                if (await page.evaluate(() => window.switchProbe.voices > 0)) break
              }
            }
            await page.keyboard.press('Escape')
            await ready()
            assert.equal(await page.evaluate(() => window.switchProbe.voices), 0)
          }
          if (i % 10 === 0) {
            if (cdp) {
              const { usedSize } = await cdp.send('Runtime.getHeapUsage')
              run.heaps.push({ index: i, MiB: Number((usedSize / 2 ** 20).toFixed(2)) })
            }
            await save()
            console.log(name, i, item.title, readyMs, 'ms')
          }
        }
        const { raf, game, ...data } = await page.evaluate(() => window.switchProbe)
        run.hostFrameIntervals = timings(raf)
        run.gameFrameIntervals = timings(game)
        run.switchTimes = timings(
          rows.slice(1).map((x) => x.readyMs),
          false,
        )
        run.data = data
        assert.equal(data.peak, 1)
        assert(
          data.maxFrames <= 2 && data.closed >= 50 && data.voices === 0 && data.closedWithSound === 0,
        )
        if (run.webAudio) assert(data.tones > 0, 'No audio oscillator exercised')
        else assert.equal(data.tones, 0)
        assert(data.down >= 10 && data.up === data.down)
        assert.equal(rows.filter((x) => x.heavy).length, 6)
        // Navigate to an independently served page, then verify that both card and directory page return.
        const last = await title(),
          pageNo = await page.locator('#page-no').textContent()
        await page.goto(site + '/playback.html')
        await page.goBack()
        await ready()
        assert.equal(await title(), last)
        assert.equal(await page.locator('#page-no').textContent(), pageNo)
        run.returnToCard = true
        await page.reload()
        await ready()
        assert.equal(await title(), last)
        run.reload = true
        // Rapid input while the publisher is responding must still select exactly one active pane.
        await page.evaluate(() => {
          for (let i = 0; i < 6; i++) document.querySelector('#prev').click()
        })
        await ready(last)
        await page.waitForTimeout(550)
        assert.equal(await page.locator('.frames .pane:not(.standby) iframe').count(), 1)
        assert.equal(await page.evaluate(() => window.switchProbe.peak), 1)
        assert.deepEqual(errors, [])
        run.burst = true
        console.log('PASS ' + name, run.data, run.switchTimes, run.gameFrameIntervals)
      } catch (error) {
        run.error = String(error)
        await shot('failure').catch(() => {})
        throw error
      } finally {
        await save()
        await browser.close()
      }
    }
    summary.complete = true
    await save()
  },
  { p50: true, overrides: { P40_SWITCH_FIXTURES: '51' } },
)
