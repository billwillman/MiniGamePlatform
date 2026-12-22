import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { cluster } from '../../Server/deploy/local.mjs'
import { unzipSync, zipSync } from 'fflate'
import { chromium } from '@playwright/test'

const root = await mkdtemp(join(tmpdir(), 'flipplay-sdk-'))
const port = Number(process.env.P24_PORT ?? 5770)
const app = await cluster({ root, port, pgPort: port + 10000, p27: true })
const [player, admin, , creator] = app.origins
const dir = resolve('test-results/p27')
const report = { packages: [] }
const nodes = new Set()
async function send(site, path, auth = {}, body, expected = 200) {
  const zip = Buffer.isBuffer(body)
  const res = await fetch(site + path, {
    headers: {
      origin: site,
      ...auth,
      ...(body ? { 'content-type': zip ? 'application/zip' : 'application/json' } : {}),
    },
    method: body ? 'POST' : 'GET',
    body: zip ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  const text = await res.text()
  nodes.add(res.headers.get('x-flipplay-instance'))
  assert.equal(res.status, expected, path + ' ' + text.slice(0, 240))
  return JSON.parse(text)
}
const account = '/api/v1/player'
async function login(site, alias) {
  const { id, file } = await send(site, account + '/code', {}, { email: alias + '@example.test' })
  const code = await readFile(join(root, 'mail', file), 'utf8')
  const res = await fetch(site + account + '/login', {
    headers: { origin: site, 'content-type': 'application/json' },
    method: 'POST',
    body: JSON.stringify({ id, code }),
  })
  assert.equal(res.status, 200)
  const user = await res.json()
  return { cookie: res.headers.get('set-cookie').split(';')[0], 'x-player': user.player.id }
}
let browser
try {
  await mkdir(dir, { recursive: true })
  const auth = { authorization: 'Bearer ' + (await readFile(join(root, 'operator.key'), 'utf8')).trim() }
  const applicant = await login(player, 'creator')
  await send(player, account + '/creator/apply', applicant, { reason: '接入测试申请' })
  const ops = '/api/v1/admin/operations/creators'
  const { items } = await send(admin, ops, auth)
  const row = items.find((x) => x.id === applicant['x-player'])
  await send(admin, ops + '/' + row.id, auth, { status: 'active', revision: row.revision })
  const owner = await login(creator, 'creator')
  browser = await chromium.launch()
  const ctx = await browser.newContext({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  const [name, value] = owner.cookie.split('=')
  await ctx.addCookies([{ name, value, url: creator, httpOnly: true }])
  const studio = await ctx.newPage()
  await studio.goto(creator)
  studio.setDefaultTimeout(15000)
  const packages = resolve('Server/dist-p27/samples')
  const upload = async (id) => {
    const archive = await readFile(resolve(packages, id + '.zip'))
    const files = unzipSync(archive)
    const manifest = JSON.parse(Buffer.from(files['game.json']))
    const path = '/api/v1/creator/games/' + id
    if (id === 'skyline') {
      const change = (patch) =>
        Buffer.from(
          zipSync({ ...files, 'game.json': Buffer.from(JSON.stringify({ ...manifest, ...patch })) }),
        )
      for (const bad of [
        { orientation: 'left' },
        { inputs: ['tap', 'tap'] },
        { multiplayer: { template: 'rally-v1', seats: 2 } },
        { locales: { en: { title: 'bad' } } },
      ]) {
        await send(creator, '/api/v1/creator/uploads', owner, change(bad), 422)
      }
    }
    await studio.getByRole('button', { name: '上传 ZIP' }).click()
    await studio.locator('input[type=file]').setInputFiles(resolve(packages, id + '.zip'))
    const response = studio.waitForResponse(
      (r) => r.url() === creator + '/api/v1/creator/uploads' && r.request().method() === 'POST',
      { timeout: 60000 },
    )
    await studio.getByRole('button', { name: '上传并校验' }).click()
    const result = await response
    assert.equal(result.status(), 200, 'Creator web upload ' + id)
    const {
      versions: [{ snapshot }],
      revision,
    } = await send(creator, path, owner)
    await studio.locator('.choice[data-id="' + id + '"]').waitFor()
    await studio.getByRole('button', { name: '接入报告', exact: true }).first().waitFor()
    await studio.screenshot({ path: resolve(dir, id + '-creator.png') })
    let rev = revision
    const target = path + '/' + snapshot
    const deadline = Date.now() + 45000
    let check
    do {
      await sleep(450)
      check = await send(creator, target + '/checks', owner)
    } while (Date.now() < deadline && ['queued', 'running'].includes(check.state))
    if (check.image) await writeFile(resolve(dir, id + '-trial.jpg'), Buffer.from(check.image, 'base64'))
    const evidence = check.history[0]?.report
    console.log(
      id,
      check.state,
      evidence?.readyMs,
      evidence?.interactiveMs,
      evidence?.bytes,
      evidence?.errors,
    )
    if (check.state !== 'pass') {
      const preview = await send(creator, target + '/preview', owner, {})

      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      })
      page.on('console', (msg) => console.log(msg.text().slice(0, 300)))
      page.on('pageerror', (err) => console.log(err.message))
      page.on('requestfailed', (req) => console.log('failed', req.url().split('/').pop()))
      await page.goto(creator + '/trial.html')
      await page.evaluate((args) => window.trialStart(args), { ...manifest, url: preview.url })
      await sleep(9000)
    }
    assert.equal(check.state, 'pass')
    assert.equal(evidence.resumed, true)
    report.packages.push({ id, snapshot, ...evidence })
    for (const action of ['community', 'submit', 'approve']) {
      const review = action === 'approve'
      const response = await send(
        review ? admin : creator,
        (review ? '/api/v1/admin/review/' + id : path) + '/decision',
        review ? auth : owner,
        { action, snapshot, revision: rev },
      )
      rev = response.revision
    }
    const release = await send(player, '/api/v1/channels/community/' + id)
    assert.equal(release.snapshot, snapshot)
    assert.deepEqual(release.manifest.inputs, manifest.inputs)
    return snapshot
  }
  const snapshot = await upload('skyline')
  const a = await login(player, 'first')
  const b = await login(player, 'second')
  const play = (auth, path, data, status) => send(player, account + path, auth, data, status)
  const start = async (auth) => (await play(auth, '/games/skyline/runs', { snapshot })).id
  const run = await start(a),
    other = await start(b)
  const route = '/platform/skyline',
    query = route + '?snapshot=' + snapshot
  const level = (attempt, status = 200, passed = attempt === 3) =>
    play(
      a,
      route,
      { snapshot, run, request: { kind: 'level', level: 'dawn', attempt, passed, durationMs: 1570 } },
      status,
    )
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => level((i % 3) + 1)))
  assert.ok(results.every((x) => x.recorded))
  await level(1, 409, true)
  await level(0, 400)
  await level(1000001, 400)
  await level(undefined)
  const insights = await send(creator, '/api/v1/creator/games/skyline/' + snapshot + '/insights', owner)
  assert.ok(insights.starts >= 1)
  assert.deepEqual(insights.levels[0], {
    level: 'dawn',
    attempts: 3,
    clears: 1,
    entries: 1,
    retries: 2,
    completed: 1,
    unresolved: 0,
  })
  report.insights = insights
  const info = await play(a, query)
  assert.deepEqual(info.unlocked, ['bright', 'again'])
  assert.deepEqual(info.levels[0], {
    level: 'dawn',
    attempts: 3,
    clears: 1,
    bestMs: 1570,
    totalAttempts: 3,
    totalClears: 1,
  })
  const link = (actor, target, action) =>
    play(actor, '/social/players/' + target['x-player'] + '/' + action, { on: true })
  await play(b, route, { snapshot, run: other, request: { kind: 'score', board: 'lights', score: 20 } })
  const goals = async () => play(a, query + '&board=lights&rivals=1')
  await link(a, b, 'follow')
  assert.deepEqual(await goals(), { kind: 'rivals', targets: [] })
  await link(b, a, 'follow')
  assert.deepEqual(await goals(), { kind: 'rivals', targets: [20] })
  await link(a, b, 'block')
  assert.deepEqual(await goals(), { kind: 'rivals', targets: [] })
  report.sdk = {
    ...info,
    concurrent: results.length,
    instances: [...nodes].filter(Boolean),
    mutualOnly: true,
  }
  console.log(report.sdk)
  if (existsSync(resolve(packages, 'moonhop.zip'))) await upload('moonhop')
  if (existsSync(resolve(packages, 'pulse.zip'))) await upload('pulse')
  await writeFile(resolve(dir, 'p24.json'), JSON.stringify(report, null, 2))
} finally {
  await browser?.close()
  await app.stop()
  if (root.startsWith(join(tmpdir(), 'flipplay-sdk-')))
    await rm(root, { recursive: true, force: true, maxRetries: 4 })
}
