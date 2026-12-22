import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { zipSync, unzipSync } from 'fflate'
import { chromium } from '@playwright/test'
import pg from 'pg'
import { gameLab } from './p50-game-lab.mjs'
const out = 'test-results/p51'
await mkdir(out, { recursive: true })
const root = await mkdtemp(join(tmpdir(), 'flipplay-engine-engineering-'))
let app, browser, db
const results = {}
const exports = {
  unity:
    process.env.P51_UNITY ||
    join((await readFile('test-results/p50/unity/last.txt', 'utf8')).trim(), 'Star'),
  godot: process.env.P51_GODOT || 'test-results/p40/godot',
}
async function makeZip(engine) {
  const dir = exports[engine],
    entries = {}
  for (const file of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const path = join(file.parentPath, file.name),
      name = path.slice(dir.length + 1).replaceAll('\\', '/')
    if (name.startsWith('source/')) continue
    entries[(engine === 'unity' ? 'Star/' : '') + name] = await readFile(path)
  }
  const zip = Buffer.from(zipSync(entries, { level: 1 }))
  await writeFile(join(out, engine + '.zip'), zip)
  return zip
}
try {
  const lab = await gameLab(root, { constrained: process.argv.includes('--constrained') })
  app = lab.app
  const { creator, call, owner, ops, admin, player, login } = lab
  const uploads = '/api/v1/creator/uploads',
    games = '/api/v1/creator/games/'
  db = new pg.Pool({ connectionString: app.pg.url, max: 2 })
  browser = await chromium.launch()
  const ctx = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 360, height: 790 },
    locale: 'zh-CN',
  })
  const [name, value] = owner.cookie.split('=')
  await ctx.addCookies([{ name, value, url: creator }])
  const page = await ctx.newPage()
  page.setDefaultTimeout(12000)
  const uiErrors = []
  page.on('pageerror', (e) => uiErrors.push(e.message))
  await page.goto(creator)
  const capture = async (name) => {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    )
    assert(!overflow, 'horizontal overflow ' + name)
    await page.screenshot({ path: join(out, name + '.png') })
  }
  const source = {}
  for (const engine of ['unity', 'godot']) {
    const zip = await makeZip(engine)
    let response
    if (engine === 'unity') {
      await page.locator('.title button.primary').click()
      await page.locator('input[type=file]').setInputFiles(join(out, engine + '.zip'))
      await capture('mobile-upload')
      const result = page.waitForResponse(
        (r) => r.url() === creator + uploads && r.request().method() === 'POST',
      )
      await page.locator('#actions button.primary').click()
      const uploaded = await result
      assert.equal(uploaded.status(), 200)
      const id = (await call(creator, games.slice(0, -1), owner)).games.find((i) =>
        i.id.startsWith('unity-'),
      ).id
      response = { id, snapshot: (await call(creator, games + id, owner)).versions.at(-1).snapshot }
      await page.locator('.engine-result').first().waitFor()
    } else response = await call(creator, uploads, owner, zip)
    source[engine] = { ...response, zip }
    console.log(engine, response.id, zip.length)
  }
  for (const [engine, { id, snapshot, zip }] of Object.entries(source)) {
    const path = games + id
    const get = () => call(creator, path, owner)
    let state, project
    for (let i = 0; i < 200; i++) {
      project = await get()
      const job = project.versions.find((v) => v.snapshot === snapshot).optimization
      assert(job)
      if (job.state !== state) console.log(engine, job.state, job.reason)
      state = job.state
      if (['failed', 'done'].includes(state)) break
      await wait(600)
    }
    const saved = await fetch(creator + path + '/' + snapshot + '/original', {
      headers: { origin: creator, ...owner },
    })
    assert.equal(saved.status, 200)
    assert(zip.equals(Buffer.from(await saved.arrayBuffer())))
    results[engine] = { zip: zip.length, identical: true, versions: [] }
    for (const v of project.versions) {
      const url = path + '/' + v.snapshot
      const checks = await call(creator, url + '/checks', owner)
      const report = checks.history[0]?.report
      console.log(engine, v.number, checks.state, v.bytes, report?.bytes, report?.errors)
      results[engine].versions.push({
        version: v.number,
        state: checks.state,
        stored: v.bytes,
        job: v.optimization,
        report,
      })
      if (checks.image)
        await writeFile(join(out, engine + '-' + v.number + '.jpg'), Buffer.from(checks.image, 'base64'))
      if (checks.state === 'failed') {
        const preview = await call(creator, url + '/preview', owner, {})
        const page = await browser.newPage({
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
        })
        page.on('pageerror', (e) => console.log('error', e.message.slice(0, 200)))
        page.on('console', (m) => console.log(m.text().slice(0, 220)))
        page.on('requestfailed', (r) => console.log(r.url().split('/').pop(), r.failure()))
        await page.goto(creator + '/trial.html')
        await page.evaluate((g) => window.trialStart(g), { ...v.manifest, url: preview.url })
        await wait(3500)
        await page.screenshot({ path: join(out, engine + '-debug.png') })
        await page.close()
      }
    }
    await writeFile(join(out, 'results.json'), JSON.stringify(results, null, 2))
  }

  assert.equal(uiErrors.length, 0)
  const open = page.getByRole('button', { name: '查看优化草稿' })
  await open.waitFor()
  await open.tap()
  await page.locator('.engine-result strong').first().waitFor()
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [844, 390],
    [1280, 800],
  ]) {
    await page.setViewportSize({ width, height })
    assert(
      await page
        .locator('.overview .summary')
        .evaluate((el) => el.clientWidth >= Math.min(200, window.innerWidth * 0.55)),
    )
    const card = page.locator('.engine-result').first()
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await wait(120)
    await capture('result-' + width)
    if (width === 390)
      await page.locator('.overview').screenshot({ path: join(out, 'mobile-summary.png') })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '下载原包' }).tap(),
  ])
  assert(source.unity.zip.equals(await readFile(await download.path())))
  const actor = await login(player, 'engine-tester')
  for (const engine of ['unity', 'godot']) {
    const { id, snapshot, zip } = source[engine]
    const [opt, raw] = results[engine].versions
    assert(raw && opt && opt.job.state === 'done')
    assert.equal(opt.job.source, snapshot)
    assert.equal(opt.stored < raw.stored, true)
    assert(opt.report.resumed && opt.report.interactiveMs && opt.report.bytes < raw.report.bytes)
    assert.equal(opt.report.files.filter((r) => r.path.startsWith('fp-parts/')).length, opt.job.parts)
    const original = await fetch(creator + games + id + '/' + snapshot + '/original', {
      headers: { origin: creator, ...actor },
    })
    assert([401, 403, 404].includes(original.status))
    const project = await call(creator, games + id, owner)
    assert(!project.live && !project.channels.community && !project.channels.pending)
    assert.equal(project.versions.length, 2)
    await call(creator, games + id + '/decision', owner, {
      revision: project.revision,
      action: 'community',
      snapshot: opt.job.result,
    })
    const play = await browser.newPage({
      viewport: { width: 390, height: 844 },
      locale: 'zh-CN',
      isMobile: true,
      hasTouch: true,
    })
    const [n, v] = actor.cookie.split('=')
    await play.context().addCookies([{ url: player, name: n, value: v }])
    const errors = []
    play.on('pageerror', (e) => errors.push(e.message))
    play.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url().split('/').pop()])
    })
    play.setDefaultTimeout(15000)
    await play.goto(player + '/p/' + id)
    await play
      .locator('#pane[data-state=demo]')
      .waitFor()
      .catch(async (e) => {
        console.log('community', errors, (await play.locator('body').innerText()).slice(0, 215))
        throw e
      })
    await play.getByRole('button', { name: '开始游戏' }).tap()
    await wait(600)
    const pane = play.locator('#pane[data-state=play]')
    await pane.waitFor()
    for (let i = 0; i < 3; i++) {
      const box = await pane.boundingBox()
      await play.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
      await wait(360)
    }
    await pane.screenshot({ path: join(out, engine + '-play.png') })
    await play.setViewportSize({ width: 844, height: 390 })
    await wait(500)
    await pane.screenshot({ path: join(out, engine + '-landscape.png') })
    assert.deepEqual(errors, [])
    await play.close()
    const stored = (await db.query('select files from versions where snapshot=$1', [opt.job.result]))
      .rows[0].files
    const module = Object.keys(unzipSync(zip)).find((k) => k.endsWith('.wasm'))
    const rawBytes = Buffer.from(unzipSync(zip)[module])
    const fragments = []
    for (const key of Object.keys(stored)
      .filter((k) => k.endsWith('.wasmbr'))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
      const res = await fetch(app.origins[2] + '/community/' + id + '/' + opt.job.result + '/' + key)
      assert.equal(res.headers.get('content-encoding'), 'br')
      assert(stored[key].size <= 1048576)
      fragments.push(Buffer.from(await res.arrayBuffer()))
    }
    assert(Buffer.concat(fragments).equals(rawBytes))
    results[engine].community = {
      touch: true,
      rotation: true,
      wasmIdentical: true,
      nonOwnerDenied: true,
    }
    console.log('verified community', engine)
  }
  const { id, zip, snapshot } = source.unity
  const postRaw = (body) =>
    fetch(creator + uploads, {
      method: 'POST',
      headers: { origin: creator, ...owner, 'content-type': 'application/zip' },
      body,
    })
  const uploadsAt = performance.now()
  const responses = await Promise.all(Array.from({ length: 12 }, () => postRaw(zip)))
  const status = {}
  for (const resp of responses) {
    status[resp.status] = (status[resp.status] || 0) + 1
    assert([200, 429, 503].includes(resp.status))
    if (resp.status === 503) assert.equal(resp.headers.get('retry-after'), '1')
    if (!resp.ok) await resp.body?.cancel()
    if (resp.ok) assert.equal((await resp.json()).duplicate, true)
  }
  assert(status[200] >= 1)
  assert.equal(
    (await db.query('select count(*)::int n from engine_jobs where source=$1', [snapshot])).rows[0].n,
    1,
  )
  assert.equal((await call(creator, games + id, owner)).versions.length, 2)
  const elapsedMs = Math.round(performance.now() - uploadsAt)
  await wait(1100)
  const afterLoad = await postRaw(zip)
  assert.equal(afterLoad.status, 200)
  assert.equal((await afterLoad.json()).duplicate, true)
  results.burst = { status, elapsedMs, jobs: 1, retry: afterLoad.status }
  console.log('burst', results.burst)
  // A reserved loader name is harmless on the source, but cannot be overwritten by the optimizer.
  const badZip = Buffer.from(
    zipSync({ ...unzipSync(zip), 'Star/fp-loader.js': Buffer.from('// custom loader') }, { level: 1 }),
  )
  const bad = await call(creator, uploads, owner, badZip)
  const path = games + id + '/' + bad.snapshot
  const untilFailed = async () => {
    for (let i = 0; i < 120; i++) {
      const project = await call(creator, games + id, owner)
      const v = project.versions[0]
      assert.equal(project.channels.community, results.unity.versions[0].job.result)
      assert.equal(project.versions.length, 3)
      if (v.optimization?.state === 'failed') return v.optimization.reason
      await wait(450)
    }
    assert.fail('No failure status')
  }
  const reason = await untilFailed()
  assert.match(reason, /冲突/)
  const check = await call(creator, path + '/checks', owner)
  assert.equal(check.state, 'pass')
  const returned = await fetch(creator + path + '/original', { headers: { origin: creator, ...owner } })
  assert(badZip.equals(Buffer.from(await returned.arrayBuffer())))
  await page.goto(creator)
  await page.locator('.choice[data-id="' + id + '"]').tap()
  await page.getByRole('button', { name: '重新优化' }).waitFor()
  await page
    .locator('.engine-result')
    .first()
    .evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await capture('mobile-retry')
  const attempts = await Promise.all(
    [1, 2].map(() =>
      fetch(creator + path + '/optimize', {
        method: 'POST',
        headers: { origin: creator, ...owner, 'content-type': 'application/json' },
        body: '{}',
      }),
    ),
  )
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409])
  assert.equal(await untilFailed(), reason)
  assert.equal(
    (
      await db.query(
        'SELECT count(*)::int n FROM engine_jobs WHERE preview_digest IS NOT NULL OR preview_files IS NOT NULL',
      )
    ).rows[0].n,
    0,
  )
  results.fallback = {
    reason,
    retry: [200, 409],
    byteIdentical: true,
    sourceTrial: check.state,
    communityUntouched: true,
  }
  results.creatorViewports = [320, 390, 844, 1280]
  await writeFile(join(out, 'results.json'), JSON.stringify(results, null, 2))
  console.log('fallback and UI verified', uiErrors)
  assert.deepEqual(uiErrors, [])
} finally {
  await db?.end()
  await browser?.close()
  await app?.stop()
  await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
}
