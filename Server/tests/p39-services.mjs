import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { chromium, webkit } from '@playwright/test'
import pg from 'pg'
import { temporary } from './p39-cluster.mjs'

const p50 = process.argv.includes('--p50')
const output = p50 ? 'test-results/p50/' : 'test-results/p39/'
const stats = (times) => {
  const sorted = times.toSorted((a, b) => a - b)
  const p = (x) => Math.ceil(sorted[Math.ceil(times.length * x) - 1])
  return { requests: times.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1) }
}
const parallel = (n, callback) => Promise.all(Array.from({ length: n }, (_, i) => callback(i)))
async function sw() {
  const handlers = {},
    sent = []
  const self = {
    addEventListener: (type, fn) => (handlers[type] = fn),
    registration: { showNotification: (...args) => sent.push(args) },
    location: { origin: 'https://example.test' },
    clients: { matchAll: async () => [], openWindow: (u) => sent.push(u) },
  }
  runInNewContext(await readFile('Client/Player/src/cache/alert-worker.js', 'utf8'), { self, URL })
  const push = (data) => handlers.push({ data: { json: () => data }, waitUntil: () => {} })
  push({ topic: 'invalid', id: '1' })
  push({ topic: 'duel', id: '12' })
  push({ topic: 'wish', id: '14' })
  assert.equal(sent.length, 2)
  assert.equal(sent[0][1].tag, 'fp-duel-12')
  let done
  handlers.notificationclick({
    notification: { ...sent[0][1], close() {} },
    waitUntil: (p) => {
      done = p
    },
  })
  await done
  assert.equal(sent[2], '/')
}
await sw()
await temporary(
  p50 ? 6560 : 5960,
  async (app, root) => {
    const file = output + 'scale.json'
    await writeFile(file, '{"complete":false}')
    const site = app.origins[0]
    const db = new pg.Client({ connectionString: app.pg.url })
    await db.connect()
    const prefix = '/api/v1/player'
    async function call(path, identity = {}, body, status = 200) {
      const start = performance.now()
      const r = await fetch(site + path, {
        method: body ? 'POST' : 'GET',
        headers: { origin: site, ...identity, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      })
      const data = await r.json()
      if (status) assert.equal(r.status, status, path + ' ' + JSON.stringify(data).slice(0, 100))
      return {
        data,
        status: r.status,
        ms: performance.now() - start,
        instance: r.headers.get('x-flipplay-instance'),
        source: r.headers.get('x-flipplay-page'),
        cookie: r.headers.get('set-cookie')?.split(';')[0],
      }
    }
    async function login(name) {
      const { data: c } = await call(prefix + '/code', {}, { email: name + '@example.test' })
      const { data, cookie } = await call(
        prefix + '/login',
        {},
        { id: c.id, code: await readFile(join(root, 'mail', c.file), 'utf8') },
      )
      return { cookie, 'x-player': data.player.id }
    }
    const catalog = () => call('/catalog.json')
    const command = async (user, body, status) => call(prefix + '/peers', user, body, status)
    const state = (user, code, status) => call(prefix + '/peers/' + code, user, undefined, status)
    const alert = (user, enabled) =>
      call(prefix + '/peers/alerts', user, enabled === undefined ? undefined : { enabled })
    const summary = { simulated: true }
    async function pressure() {
      const list = []
      const start = performance.now()
      await parallel(32, async () => {
        for (let i = 0; i < 25; i++) list.push(await catalog())
      })
      const nodes = new Set(list.map((i) => i.instance))
      assert.equal(new Set(list.map((i) => i.data.directory.revision)).size, 1)
      return {
        ...stats(list.map((i) => i.ms)),
        nodes: nodes.size,
        rps: Math.round((1000 * list.length) / (performance.now() - start)),
      }
    }
    const browsers = []
    try {
      const cold = await catalog(),
        shared = await catalog()
      assert.equal(shared.source, 'shared-db')
      assert.notEqual(shared.instance, cold.instance)
      assert.deepEqual(shared.data, cold.data)
      const checked = await catalog()
      assert.equal(checked.source, 'hit')
      await db.query('UPDATE directory_state SET revision=revision+1')
      const fresh = await catalog()
      assert.notEqual(fresh.data.directory.revision, cold.data.directory.revision)
      assert.equal(fresh.source, 'query')
      assert.equal((await catalog()).source, 'shared-db')
      summary.cached = await pressure()
      await app.start(2)
      summary.expanded = await pressure()
      assert.equal(summary.expanded.nodes, 3)
      await app.shutdown(app.nodes[1])
      summary.degraded = await pressure()
      assert.equal(summary.degraded.nodes, 2)
      console.log('Scaled', summary)
      const [a, b, c] = await Promise.all(['north', 'south', 'west'].map(login))
      await alert(a, true)
      await alert(b, true)
      const { code } = (await command(a, { op: 'create' })).data
      assert.equal((await command(a, { op: 'create' })).data.code, code)
      await command(b, { op: 'join', code })
      await command(c, { op: 'join', code }, 404)
      await state(c, code, 404)
      await command(b, { op: 'move', code, move: 1 }, 409)
      await command(a, { op: 'accept', code })
      await command(a, { op: 'move', code, move: 1 })
      assert.equal((await state(b, code)).data.other, null)
      await command(a, { op: 'move', code, move: 2 }, 409)
      const race = await parallel(10, () => command(b, { op: 'move', code, move: 0 }))
      assert(race.every((r) => r.data.result === 'lose'))
      assert.equal((await state(a, code)).data.result, 'win')
      await db.query(
        `INSERT INTO alert_outbox(owner,kind,origin) SELECT $1,'duel','test-'||g FROM generate_series(1,256) g`,
        [a['x-player']],
      )
      for (let i = 0; i < 36; i++) {
        const {
          rows: [s],
        } = await db.query(
          `SELECT count(*)::int AS total,count(delivered)::int AS delivered,count(distinct worker)::int AS consumers FROM alert_outbox`,
        )
        summary.queue = s
        if (s.delivered === 258) break
        await delay(350)
      }
      assert.equal(summary.queue.total, 258)
      assert.equal(summary.queue.delivered, 258)
      assert.equal(summary.queue.consumers, 2)
      await alert(a, false)
      assert.equal((await alert(a)).data.delivered, 0)
      await db.query("UPDATE peer_pairs SET expires=now()-interval '1 second'")
      await state(a, code, 404)
      console.log('PASS durable delivery + idempotency + expiry', summary.queue)
      async function player(engine, auth, width, height) {
        const browser = await engine.launch()
        browsers.push(browser)
        const context = await browser.newContext({
          isMobile: true,
          hasTouch: true,
          locale: 'zh-CN',
          viewport: { width, height },
        })
        const [name, value] = auth.cookie.split('=')
        await context.addCookies([{ name, value, url: site }])
        const page = await context.newPage()
        page.setDefaultTimeout(8500)
        await page.goto(site)
        await page.locator('#stage[data-state=demo]').waitFor()
        await page.locator('#account').tap()
        await page.locator('.pair-open').tap()
        await page.locator('.pair-panel[open]').waitFor()
        return page
      }
      const host = await player(chromium, a, 320, 568)
      const guest = await player(webkit, b, 844, 390)
      await host.locator('.pair-main').tap()
      const invite = await host.locator('.pair-code').innerText()
      await guest.locator('.pair-panel input').fill(invite)
      await guest.locator('.pair-join').tap()
      await host.locator('.pair-main').tap()
      for (const [page, label] of [
        [host, 'portrait'],
        [guest, 'landscape'],
      ]) {
        await page.locator('.pair-moves').waitFor()
        assert(
          await page
            .locator('.pair-panel')
            .evaluate(
              (el) =>
                el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth,
            ),
        )
        await page.screenshot({ path: output + 'pair-' + label + '.png' })
      }
      await guest.locator('.pair-moves button').nth(2).tap()
      await host.locator('.pair-moves button').first().tap()
      await guest.locator('.pair-result').waitFor()
      assert.match(await host.locator('.pair-result').innerText(), /你赢|won/)
      summary.mobile = ['Chromium 320 × 568', 'WebKit 844 × 390']
      await writeFile(file, JSON.stringify({ ...summary, complete: true }, null, 2))
      console.log('PASS paired mobile round')
    } finally {
      await Promise.all(browsers.map((b) => b.close()))
      await db.end()
    }
  },
  { p50 },
)
