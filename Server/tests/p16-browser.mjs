import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

async function checkEngine(page) {
  await page.setContent('<canvas></canvas>')
  for (const file of ['Common/GameSdk/dist/flipplay.js', 'Client/Samples/engines/bootstrap.js'])
    await page.addScriptTag({ content: await readFile(file, 'utf8') })
  const events = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const session = '01234567-0123-0123-0123-0123456789ab'
        const attempt = '11234567-0123-0123-0123-0123456789ab'
        const { port1, port2 } = new MessageChannel()
        const trace = []
        const timer = setTimeout(
          () => reject(Error('Engine handshake timeout: ' + trace.join(','))),
          5000,
        )
        const send = (body) => port1.postMessage({ version: 1, session, body })
        window.FlipGame.attach((json) => {
          const msg = JSON.parse(json)
          trace.push(msg.type)
          if (msg.type === 'input' && msg.phase === 'down') {
            window.FlipGame.setScore(3)
            window.FlipGame.request(5, JSON.stringify({ kind: 'score', board: 'taps', score: 3 }))
          }
          if (msg.type === 'result' && msg.id === 5 && msg.result.best === 3) {
            send({ type: 'run', mode: 'pause', muted: true, fresh: false })
          }
          if (msg.type === 'run' && msg.mode === 'pause') {
            window.FlipGame.request(6, JSON.stringify({ kind: 'progress' }))
          }
          if (msg.type === 'result' && msg.id === 6 && msg.result.code === 'unavailable') {
            clearTimeout(timer)
            send({ type: 'dispose' })
            resolve(trace.slice())
          }
        })
        port1.onmessage = ({ data }) => {
          const event = data.body
          if (data.session !== session) return
          if (event.type === 'ready' && event.sdk === 2) {
            send({ type: 'run', mode: 'play', fresh: true, muted: false, attempt, sdk: 2 })
            send({ type: 'gamepad', attempt, state: { connected: true, axes: [0], buttons: [1] } })
            send({ type: 'input', phase: 'down', point: { x: 0.25, y: 0.55 } })
          }
          if (event.type === 'platform' && event.attempt === attempt && event.request.score === 3)
            send({
              type: 'platform',
              attempt,
              requestId: event.requestId,
              result: { kind: 'score', best: 3, unlocked: [] },
            })
        }
        window.postMessage({ type: 'connect', version: 1, session }, '*', [port2])
      }),
  )
  assert.deepEqual(events, ['run', 'gamepad', 'input', 'result', 'input', 'gamepad', 'run', 'result'])
}

export async function verifyPlatformBrowser({ browser, origin, cookie }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  })
  try {
    const auth = cookie.split(';')[0],
      equals = auth.indexOf('=')
    await context.addCookies([
      { url: origin, name: auth.slice(0, equals), value: auth.slice(equals + 1) },
    ])
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    await page.addInitScript(() => {
      window.padReads = 0
      Object.defineProperty(navigator, 'getGamepads', {
        value: () => {
          window.padReads++
          return [{ connected: true, mapping: 'standard', buttons: [{ value: 1 }], axes: [0, 0] }]
        },
      })
    })
    const responses = []
    page.on('response', (res) => {
      if (res.url().endsWith('/platform/canvas-2d') && res.request().method() === 'POST')
        responses.push(res.status())
    })
    await page.goto(new URL('/?game=canvas-2d', origin).href)
    await page.waitForSelector('#stage[data-state="demo"]')
    assert.equal(await page.evaluate(() => window.padReads), 0)
    const level = page.waitForResponse(
      (res) =>
        res.url().endsWith('/platform/canvas-2d') &&
        res.request().method() === 'POST' &&
        res.request().postDataJSON().request.kind === 'level',
      { timeout: 30000 },
    )
    await page.locator('#play').tap()
    const result = await level
    assert.equal(result.status(), 200, await result.text())
    assert.ok(await page.evaluate(() => window.padReads > 0))
    assert.ok(responses.every((status) => status === 200))
    await page.locator('#exit').tap()
    await page.locator('#rank').tap()
    await page.locator('#board .platform-entry').tap()
    const sheet = page.locator('#platform-details')
    await sheet.getByText('海岸试飞', { exact: false }).waitFor()
    await sheet
      .locator('select')
      .filter({ has: page.locator('option[value="rings"]') })
      .selectOption('rings')
    await sheet.getByText('个人最佳', { exact: false }).waitFor()
    await page.setViewportSize({ width: 568, height: 320 })
    assert.ok(
      await sheet.evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 1 && el.clientHeight <= innerHeight,
      ),
    )
    const polls = await page.evaluate(() => window.padReads)
    await sheet.locator('button').first().tap()
    assert.equal(await page.evaluate(() => window.padReads), polls)
    await checkEngine(await context.newPage())
    return { level: 'coast', writes: responses.length, engine: true }
  } finally {
    await context.close()
  }
}
