import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from '@playwright/test'
import pg from 'pg'
import { temporary } from './p39-cluster.mjs'

const out = 'test-results/p50/identity/'
await mkdir(out, { recursive: true })
await writeFile(out + 'results.json', '{"complete":false}')
await temporary(
  6610,
  async (app, root) => {
    const site = app.origins[0]
    const db = new pg.Client({ connectionString: app.pg.url })
    await db.connect()
    const instances = new Set()
    async function call(path, user = {}, body, status = 200) {
      const r = await fetch(site + '/api/v1/player' + path, {
        method: body ? 'POST' : 'GET',
        headers: { origin: site, ...user, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(9000),
      })
      instances.add(r.headers.get('x-flipplay-instance'))
      const value = await r.json()
      if (status !== 0) assert.equal(r.status, status, path + ' ' + r.status + ' ' + (value.error ?? ''))
      return { value, status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0] }
    }
    const request = async (...args) => (await call(...args)).value
    async function login(email) {
      const challenge = await request('/code', {}, { email })
      const r = await call(
        '/login',
        {},
        { id: challenge.id, code: await readFile(join(root, 'mail', challenge.file), 'utf8') },
      )
      return { cookie: r.cookie, 'x-player': r.value.player.id }
    }
    const parallel = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)))
    const id = (a) => a['x-player']
    const prefs = (actor) => request('/identity/settings', actor)
    const watch = (viewer, other, status) =>
      request('/identity/view/' + id(other), viewer, undefined, status)
    const link = (viewer, other) =>
      request('/social/players/' + id(other) + '/follow', viewer, { on: true })
    const current = (a, run, active = true) => request('/identity/presence', a, { run, active })
    const receipt = (run, snapshot) => ({ run, snapshot, replay: true, ruleVersion: 1 })
    const result = { simulated: true }
    try {
      const email = 'iris@erase.example.test'
      const [a, b, c] = await Promise.all([email, 'luna@example.test', 'joy@example.test'].map(login))
      const old = await login(email)
      assert.equal(id(a), id(old))
      const info = await prefs(a)
      assert(info.sessions.some((x) => x.current))
      assert.equal(info.sessions.length, 2)
      await request('/identity/session', b, { session: info.sessions.find((x) => !x.current).id }, 409)
      await request('/identity/session', a, { session: info.sessions.find((x) => !x.current).id })
      await call('/identity/settings', old, undefined, 401)
      await call('/identity/binding', a, { provider: 'email', on: false }, 409)
      const race = async (path, body) => {
        const calls = await parallel(12, () => call('/identity/' + path, a, body, 0))
        const codes = calls.map((r) => r.status)
        assert.equal(codes.filter((n) => n === 200).length, 1, JSON.stringify(codes))
        assert.equal(codes.filter((n) => n === 409).length, 11, JSON.stringify(codes))
        return { ok: 1, conflicts: 11 }
      }
      result.binding = await race('binding', { provider: 'demo-a', on: true })
      const privacy = { revision: 0, awards: 'mutual', playing: true, boards: 'mutual', photo: null }
      result.privacy = await race('privacy', privacy)
      await request('/identity/privacy', b, privacy)
      await call('/identity/privacy', c, { ...privacy, photo: 'arbitrary/text' }, 400)
      assert.equal((await prefs(a)).providers.length, 1)
      const catalog = await (await fetch(site + '/catalog.json')).json()
      const game = catalog.games.find((v) => v.manifest.id === 'canvas-2d')
      const snapshot = game.snapshot
      const { id: run } = await request('/games/canvas-2d/runs', a, { snapshot })
      await current(a, run)
      const friends = async (viewer) => (await request('/identity/friends', viewer)).friends
      await watch({}, a, 401)
      await link(b, a)
      assert.equal((await watch(b, a)).playing, null)
      assert.equal((await watch(b, a)).compare, null)
      const path = '/platform/canvas-2d'
      const body = { ...receipt(run, snapshot), request: { kind: 'score', score: 12, board: 'rings' } }
      await request(path, a, { ...body, replay: false })
      const rank = async (actor) =>
        (await request(path + '?snapshot=' + snapshot + '&board=rings', actor)).entries
      assert.equal((await rank(b)).length, 0)
      await link(a, b)
      assert.equal((await rank(b)).length, 1)
      assert.equal((await rank(c)).length, 0)
      assert.equal((await friends(b))[0].id, id(a))
      assert.equal((await friends(c)).length, 0)
      const rivals = async () =>
        (await request(path + '?snapshot=' + snapshot + '&board=rings&rivals=1', b)).targets
      assert.deepEqual(await rivals(), [12])
      await request('/identity/targets', b, { game: 'canvas-2d', disabled: true })
      assert.deepEqual(await rivals(), [])
      await request('/identity/targets', b, { game: 'canvas-2d', disabled: false })
      await db.query(
        'INSERT INTO challenge_totals(owner,rounds,games,halves,perfects) VALUES($1,1,1,1,0)',
        [id(a)],
      )
      const visible = await watch(b, a)
      assert.equal(visible.playing, game.manifest.title)
      assert.deepEqual(visible.compare.other, ['first', 'half'])
      await request('/identity/privacy', b, { ...privacy, revision: 1, awards: 'private' })
      assert.equal((await watch(b, a)).compare, null)
      await current(a, run, false)
      assert.equal((await watch(b, a)).playing, null)
      await current(a, run)
      await db.query("UPDATE playing_now SET expires=now()-interval '1 second' WHERE owner=$1", [id(a)])
      assert.equal((await friends(b)).length, 0)
      await current(a, run)
      await request('/identity/privacy', a, { ...privacy, revision: 1, playing: false })
      assert.equal((await current(a, run)).enabled, false)
      assert.equal((await watch(b, a)).playing, null)
      assert.equal((await friends(b)).length, 0)
      await request('/identity/privacy', a, { ...privacy, revision: 2 })
      assert.equal((await current(a, run)).enabled, true)
      await request('/social/players/' + id(a) + '/block', b, { on: true })
      await watch(b, a, 404)
      assert.equal((await rank(b)).length, 0)
      assert.equal((await friends(b)).length, 0)
      result.visibility = true
      console.log(
        'PASS P42 P43 binding CAS, device logout, privacy, followers, blocks, opt-out, hidden and expired presence',
      )
      const slot = '/games/canvas-2d/saves/auto'
      await request('/runs/' + run, a, { millis: 1000, finished: true })
      const save = { ...receipt(run, snapshot), score: 3, data: '{"flight":2}', revision: 0 }
      await call(path, b, body, 409)
      await call(path, a, { ...body, ruleVersion: 99 }, 409)
      await call(slot, b, save, 409)
      await call(slot, a, { ...save, ruleVersion: 99 }, 409)
      await call(slot, a, { ...save, snapshot: '0'.repeat(64) }, 409)
      await db.query("UPDATE games SET live=NULL WHERE id='canvas-2d'")
      await call(slot, a, save, 404)
      await call(path, a, body, 409)
      await db.query("UPDATE games SET live=$1 WHERE id='canvas-2d'", [snapshot])
      result.withdrawnVersion = true
      const copies = await parallel(8, () => request(slot, a, save))
      assert(copies.every((s) => s.revision === 1))
      await call(slot, a, { ...save, score: 5 }, 409)
      await parallel(4, () => request(path, a, body))
      assert.equal((await rank(a))[0].score, 12)
      assert.equal((await request(slot, a)).revision, 1)
      await db.query("UPDATE runs SET started=now()-interval '25 hours' WHERE id=$1", [run])
      await call(slot, a, { ...save, revision: 1 }, 409)
      await call(path, a, body, 409)
      result.idempotent = { duplicateSaves: 8, scoreRetries: 4, revision: 1 }
      console.log(
        'PASS P45 repeated save and score reports, expired and foreign records, conflicting revisions',
      )
      async function mobile(engine, w, h, owner, offline) {
        const browser = await engine.launch()
        const ctx = await browser.newContext({
          viewport: { width: w, height: h },
          isMobile: true,
          hasTouch: true,
          deviceScaleFactor: 2,
          locale: 'zh-CN',
        })
        const [name, value] = owner.cookie.split('=')
        await ctx.addCookies([{ name, value, url: site }])
        const page = await ctx.newPage()
        const errors = []
        page.on('pageerror', (err) => errors.push(err.message))
        page.setDefaultTimeout(13000)
        try {
          await page.goto(site + '/?game=webgl')
          await page.waitForSelector('#stage[data-state=demo]')
          await page.locator('#account').tap()
          if (offline) {
            // A delayed response from the first settings panel must not appear in the new panel.
            const endpoint = '**/api/v1/player/identity/settings'
            let resume
            const gate = new Promise((resolve) => {
              resume = resolve
            })
            await page.route(
              endpoint,
              async (route) => {
                await gate
                await route.continue()
              },
              { times: 1 },
            )
            const waiting = page.waitForRequest(endpoint)
            await page.locator('.fp-privacy').tap()
            await waiting
            await page.getByRole('button', { name: '‹ 返回主页' }).tap()
            await page.locator('.fp-sync').tap()
            const applied = page.waitForResponse(endpoint)
            resume()
            await applied
            await page.waitForTimeout(100)
            assert.equal(await page.locator('.fp-privacy-save').count(), 0)
            await page.getByRole('button', { name: '‹ 返回主页' }).tap()
            result.latePanel = true
          }
          await page.locator('.fp-privacy').tap()
          await page.locator('.fp-privacy-save').waitFor()
          await page.locator('.fp-privacy-save').scrollIntoViewIfNeeded()
          const check = () =>
            page.evaluate(() =>
              [
                document.documentElement,
                ...document.querySelectorAll('dialog[open],.social-body,.fp-stack'),
              ].every((e) => e.scrollWidth <= e.clientWidth + 2),
            )
          assert(await check())
          await page.screenshot({ path: out + engine.name() + '-privacy.png', scale: 'css' })
          if (offline) {
            const photo = page.locator('.fp-identity input[type=file]')
            await photo.setInputFiles({
              name: 'avatar.png',
              mimeType: 'image/png',
              buffer: await page.screenshot({ scale: 'css' }),
            })
            await page.locator('.fp-row .fp-photo').waitFor()
            await page.locator('.fp-privacy-save').tap()
            await page.locator('.cp-avatar .fp-photo').waitFor()
            assert.equal((await prefs(owner)).photo.length, 12288)
            await page.evaluate(() =>
              localStorage.setItem('flipplay.localbest.v2.guest.story.sample.001', '9'),
            )
            await page.locator('.fp-sync').tap()
            await page.locator('.fp-merge').tap()
            assert.equal(
              await page.evaluate(
                (id) => localStorage.getItem('flipplay.localbest.v2.' + id + '.story.sample.001'),
                id(owner),
              ),
              '9',
            )
            await page.locator('dialog[open] .dialog-head button.circle').tap()
            const opened = page.waitForResponse((r) => r.url().endsWith('/webgl/runs') && r.ok())
            await page.locator('#play').tap()
            const running = (await (await opened).json()).id
            await page.waitForTimeout(500)
            await ctx.setOffline(true)
            await page.waitForFunction(() =>
              Object.keys(localStorage).some((k) => k.startsWith('flipplay.delayed.v2.')),
            )
            const delayed = await page.evaluate(() =>
              JSON.parse(
                localStorage.getItem(
                  Object.keys(localStorage).find((k) => k.startsWith('flipplay.delayed.v2.')),
                ),
              ),
            )
            assert.equal(delayed.actor, id(owner))
            assert.equal(delayed.run, running)
            const ok = page.waitForResponse(
              (r) =>
                r.url().endsWith('/webgl/saves/auto') &&
                r.request().postDataJSON()?.replay === true &&
                r.ok(),
            )
            await ctx.setOffline(false)
            await ok
            await page.waitForFunction(
              () => !Object.keys(localStorage).some((k) => k.startsWith('flipplay.delayed.v2.')),
            )
            const persisted = await request('/games/webgl/saves/auto', owner)
            assert.equal(persisted.score, delayed.save.score)
            assert.equal(persisted.revision, delayed.save.revision + 1)
            result.offlineResume = true
            const tab = await ctx.newPage()
            await tab.goto(site + '/playback.html')
            const duplicate = (page) =>
              page.evaluate(
                async ({ delayed, actor }) => {
                  const r = await fetch('/api/v1/player/games/webgl/saves/auto', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', 'x-player': actor },
                    body: JSON.stringify({
                      ...delayed.save,
                      run: delayed.run,
                      replay: true,
                      snapshot: delayed.snapshot,
                      ruleVersion: delayed.ruleVersion,
                    }),
                  })
                  return [r.status, (await r.json()).revision]
                },
                { delayed, actor: id(owner) },
              )
            const expected = [200, persisted.revision]
            assert.deepEqual(await Promise.all([duplicate(page), duplicate(tab)]), [expected, expected])
            const [otherName, otherValue] = b.cookie.split('=')
            await ctx.addCookies([{ name: otherName, value: otherValue, url: site }])
            assert.equal((await duplicate(page))[0], 401)
            await ctx.addCookies([{ name, value, url: site }])
            await page.close()
            result.tabReplayAndSwitch = true
            await tab.getByRole('button', { name: '保存离线' }).first().tap()
            const offlinePlay = tab.getByRole('button', { name: '开玩' }).first()
            await offlinePlay.waitFor()
            const reports = []
            tab.on('request', (r) => {
              if (r.url().includes('/api/v1/player/') && r.method() === 'POST') reports.push(r.url())
            })
            await ctx.setOffline(true)
            await offlinePlay.tap()
            await tab.waitForSelector('#pane[data-state="demo"]')
            await tab.getByRole('button', { name: '开始游戏' }).tap()
            await tab.waitForSelector('#pane[data-state="play"]')
            await tab.tap('#pane')
            await tab.waitForFunction(
              (actor) =>
                Object.keys(localStorage).some(
                  (k) =>
                    k.startsWith('flipplay.localbest.v2.' + actor + '.') &&
                    k.includes('.sample.') &&
                    !k.endsWith('.001'),
                ),
              id(owner),
              { timeout: 7000 },
            )
            assert.deepEqual(reports, [])
            result.offlineLocalOnly = true
          }
          assert.deepEqual(errors, [])
        } catch (error) {
          await ctx
            .pages()
            .at(-1)
            ?.screenshot({ path: out + 'failure-' + engine.name() + '.png', scale: 'css' })
          throw error
        } finally {
          await browser.close()
        }
      }
      await mobile(chromium, 320, 568, c, true)
      await mobile(webkit, 844, 390, b, false)
      result.mobile = ['Chromium 320x568', 'WebKit 844x390']
      const deletion = await request('/identity/deletion', a)
      assert(deletion.preview && deletion.counts.saves === 1 && deletion.counts.bindings === 1)
      await db.query('INSERT INTO privacy_cleanups(owner) VALUES ($1),($2)', [id(a), id(b)])
      const clean = async () => (await db.query('SELECT fp_cleanup_test_profiles() n')).rows[0].n
      assert.equal(await clean(), 1)
      assert.equal(await clean(), 0)
      assert.equal((await prefs(b)).playing, true)
      await call('/identity/settings', a, undefined, 401)
      assert.equal(instances.size, 2)
      result.nodes = instances.size
      result.previewAndCleanup = true
      await writeFile(out + 'results.json', JSON.stringify({ ...result, complete: true }, null, 2))
      console.log('PASS P42 P43 P45 mobile account controls, offline replay, test-only cleanup', result)
    } finally {
      await db.end()
    }
  },
  { p50: true },
)
