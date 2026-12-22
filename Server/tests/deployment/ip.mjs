// Run against a staging build for 192.0.2.40. All actual listeners are loopback-only.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { get } from 'node:http'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { verifyPasswords } from './passwords.mjs'
import { chromium } from '@playwright/test'
import pg from 'pg'
import { postgres } from '../../deploy/postgres.mjs'
import { stagingOrigins } from '../../deploy/environment.mjs'

const ip = '192.0.2.40'
const [player, admin, game, creator] = stagingOrigins(ip)
const loop = '127.0.0.2'
const host = '127.0.0.1'
const sources = [host, '127.0.0.3', '127.0.0.4']
const base = 26391
const dir = await mkdtemp(join(tmpdir(), 'flipplay-ip-test-'))
const key = randomBytes(32).toString('hex')
const children = []
let database, browser
const errors = []
function start(executable, args, env) {
  const child = spawn(executable, args, {
    windowsHide: true,
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  children.push(child)
  return child
}
function readyStatus(port, localAddress, path = '/readyz') {
  return new Promise((resolve, reject) => {
    const request = get(
      {
        hostname: loop,
        port,
        localAddress,
        agent: false,
        path,
        headers: { host: ip + ':' + port },
      },
      (response) => {
        response.resume()
        resolve(response.statusCode)
      },
    )
    request.setTimeout(5000, () => request.destroy(Error('Caddy readiness timed out')))
    request.on('error', reject)
  })
}
async function until(query, label, rounds = 100) {
  for (let i = 0; i < rounds; i++) {
    if (children.some((c) => c.exitCode !== null)) throw Error('Server exited during ' + label)
    if (await query()) return
    await wait(300)
  }
  throw Error('Timed out waiting for ' + label)
}
try {
  assert.deepEqual(JSON.parse(await readFile('Server/dist-p50/origins.json', 'utf8')), [player, game])
  database = await postgres(dir, 26401)
  const db = new pg.Client({ connectionString: database.url })
  await db.connect()
  try {
    await db.query('CREATE DATABASE flipplay_test')
  } finally {
    await db.end()
  }
  const env = {
    ...process.env,
    APP_ENV: 'staging',
    STAGING_IP: ip,
    P9_INSTANCE: 'test',
    P9_LISTEN_PORT: String(base),
    P9_DATABASE_URL: new URL('/flipplay_test', database.url).href,
    P9_OPERATOR_KEY: key,
    P9_DATA: join(dir, 'state'),
    STAGING_TRIAL_PROXY: 'http://' + loop + ':6510',
  }
  const entry = 'Server/dist-p50/staging.mjs'
  execFileSync(process.execPath, [entry, '--migrate'], { env, windowsHide: true, stdio: 'inherit' })
  // The same release must also be safe to deploy again.
  execFileSync(process.execPath, [entry, '--migrate'], { env, windowsHide: true, stdio: 'inherit' })
  start(process.execPath, [entry], env)
  start(process.execPath, ['Server/deploy/room-service.mjs'], env)
  start(
    process.env.CADDY_BIN || 'caddy',
    ['run', '--adapter', 'caddyfile', '--config', resolve('Server/deploy/Caddyfile.staging')],
    {
      ...process.env,
      CADDY_BIND: loop,
      STAGING_IP: ip,
      PLAYER_A: host + ':' + base,
      ADMIN_A: host + ':' + (base + 1),
      GAME_A: host + ':' + (base + 2),
      CREATOR_A: host + ':' + (base + 3),
      ROOM_SERVICE: host + ':5394',
      HOME: dir,
      APPDATA: dir,
      XDG_DATA_HOME: dir,
      XDG_CONFIG_HOME: dir,
    },
  )
  start(process.execPath, ['Server/deploy/optimization.mjs', '--service'], env)
  for (const port of [5394, 5395])
    await until(
      () =>
        fetch('http://' + host + ':' + port + '/readyz').then(
          (r) => r.ok,
          () => false,
        ),
      'port ' + port,
    )
  browser = await chromium.launch({
    args: ['--no-proxy-server', '--host-resolver-rules=MAP ' + ip + ' ' + loop],
  })
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    locale: 'zh-CN',
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.setDefaultTimeout(15000)
  for (const origin of [game, admin, creator, player]) {
    const response = await page.goto(origin + (origin === game ? '/readyz' : '/'))
    assert.equal(response.status(), 200, origin)
    assert.equal(await page.evaluate(() => location.origin), origin)
    assert.equal(await page.evaluate(() => isSecureContext), false)
  }
  for (const source of sources) {
    for (const port of [6500, 6501, 6502, 6503]) {
      assert.equal(await readyStatus(port, source), 200)
      if (port !== 6502) assert.equal(await readyStatus(port, source, '/'), 200)
    }
    assert.equal(await readyStatus(6500, source, '/api/v1/catalog'), 200)
    assert.equal(await readyStatus(6503, source, '/api/v1/creator/games'), 401)
    assert.equal(await readyStatus(6503, source, '/api/v1/creator/terms'), 401)
    assert.equal(await readyStatus(6501, source, '/api/v1/admin/games'), 401)
    assert.equal(await readyStatus(6501, source, '/api/v1/admin/operations/creators'), 401)
    assert.equal(await readyStatus(6501, source, '/api/v1/catalog'), 404)
  }
  console.log('PASS all four staging sites on three source addresses, protected admin data')
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('iframe')).some((f) => f.src.includes(':6502/games/')),
  )
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  // The IP login no longer displays a mailbox file. Exercise HTTP copying on a real share link.
  await page.locator('#discover').click()
  await page.getByRole('button', { name: '分享 · 二维码' }).first().click()
  const sheet = page.locator('.work-sheet')
  const link = sheet.getByLabel('分享链接')
  const url = await link.inputValue()
  assert.ok(url.startsWith(player + '/'))
  const copy = sheet.getByRole('button', { name: '复制链接' })
  const toast = sheet.locator('.social-toast')
  assert.equal(await page.evaluate(() => typeof navigator.clipboard), 'undefined')
  await copy.click()
  assert.equal(await toast.textContent(), '链接已复制')
  await sheet.evaluate((el) => {
    const target = document.createElement('input')
    target.id = 'paste-test'
    el.append(target)
    target.focus()
  })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v')
  assert.equal(await page.locator('#paste-test').inputValue(), url)
  await page.evaluate(() => {
    document.execCommand = () => false
  })
  await copy.click()
  assert.equal(await toast.textContent(), '请点选链接手动复制')
  assert.equal(await link.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), url)
  await page.evaluate(() => {
    delete document.execCommand
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new DOMException('Denied', 'NotAllowedError')
        },
      },
    })
  })
  await copy.click()
  assert.equal(await toast.textContent(), '请点选链接手动复制')
  await page.evaluate(() => {
    delete navigator.clipboard
  })
  await sheet.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByLabel('关闭面板').click()
  console.log('PASS HTTP share link copy, paste and manual selection')
  for (const n of [0, 1]) {
    await page.evaluate(
      (n) =>
        new Promise((resolve, reject) => {
          const ws = new WebSocket('ws://' + location.host + '/api/v1/player/rooms/realtime?shard=' + n)
          ws.onopen = () => {
            ws.close()
            resolve(true)
          }
          ws.onerror = () => reject(Error('WS upgrade failed'))
        }),
      n,
    )
  }
  async function call(path, input, headers = {}, zip = false) {
    const result = await page.evaluate(
      async ({ path, input, headers, zip }) => {
        const response = await fetch(path, {
          method: input ? 'POST' : 'GET',
          headers: {
            ...headers,
            ...(input ? { 'content-type': zip ? 'application/zip' : 'application/json' } : {}),
          },
          body: zip ? Uint8Array.from(atob(input), (s) => s.charCodeAt(0)) : JSON.stringify(input),
        })
        return { status: response.status, body: await response.json() }
      },
      { path, input, headers, zip },
    )
    assert.equal(result.status, 200, path + ' ' + (result.body.error ?? ''))
    return result.body
  }
  const root = '/api/v1/player'
  const { id: author, signIn } = await verifyPasswords({ browser, page, player, creator, env, entry })
  const owner = { 'x-player': author }
  const ops = { authorization: 'Bearer ' + key }
  const creators = '/api/v1/admin/operations/creators'
  const decide = async (from, status) => {
    await page.goto(admin)
    const result = await page.evaluate(async (path) => (await fetch(path)).status, creators)
    assert.equal(result, 401)
    const row = (await call(creators + '?status=' + from, undefined, ops)).items.find(
      (r) => r.id === author,
    )
    await call(creators + '/' + author, { revision: row.revision, status }, ops)
  }
  await page.locator('#account').click()
  await page.getByRole('button', { name: '申请成为创作者' }).click()
  await page.getByLabel(/申请理由/).fill('IP staging verification')
  await page.getByRole('button', { name: '提交申请' }).click()
  await page.getByText('创作者申请审核中').waitFor()
  await page.goto(creator)
  await signIn(403)
  assert.equal(
    await page.evaluate(
      async () =>
        (
          await fetch('/api/v1/creator/uploads', {
            method: 'POST',
            headers: { 'content-type': 'application/zip' },
            body: new Uint8Array(1),
          })
        ).status,
    ),
    401,
  )
  await decide('pending', 'rejected')
  await page.goto(creator)
  await signIn(403)
  await page.goto(player)
  await call(root + '/creator/apply', { reason: '再次申请测试' }, owner)
  await decide('pending', 'active')
  await page.goto(creator)
  await signIn()
  const studio = await context.newPage()
  await studio.goto(creator)
  await studio.getByText('我的作品', { exact: true }).waitFor()
  await decide('active', 'suspended')
  await studio.getByRole('button', { name: '刷新', exact: true }).click()
  await studio.getByRole('heading', { name: '创作者登录' }).waitFor()
  assert.equal(await studio.getByText('上传 ZIP').count(), 0)
  await studio.close()
  await page.goto(creator)
  await signIn(403)
  await decide('suspended', 'active')
  const adminUpload = await page.evaluate(
    async (headers) =>
      (
        await fetch('/api/v1/admin/uploads', {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/zip' },
          body: new Uint8Array(1),
        })
      ).status,
    ops,
  )
  assert.equal(adminUpload, 403)
  await page.goto(creator)
  assert.equal((await call(root + '/me')).player, null)
  await signIn()
  console.log('PASS mobile application, pending, rejected, approved, suspended and restored creator')
  await page.goto(player)
  assert.equal((await call(root + '/me')).player.id, author)
  const cookies = (await context.cookies()).filter((c) => c.name.startsWith('flipplay_'))
  assert.deepEqual(cookies.map((c) => c.name).sort(), ['flipplay_6500', 'flipplay_6503'])
  assert.ok(cookies.every((c) => c.httpOnly && !c.secure && c.sameSite === 'Strict'))
  await page.goto(creator)
  const samples = 'Server/dist-p50/samples/'
  const zip = await readFile(samples + 'studio-flight-v1.zip')
  const { id, snapshot } = await call('/api/v1/creator/uploads', zip.toString('base64'), owner, true)
  const jobs = new pg.Client({ connectionString: env.P9_DATABASE_URL })
  await jobs.connect()
  try {
    await until(async () => {
      const {
        rows: [job],
      } = await jobs.query('SELECT state FROM studio_trials WHERE snapshot=$1', [snapshot])
      if (job?.state === 'failed') throw Error('IP sandbox trial failed')
      return job?.state === 'pass'
    }, 'IP sandbox trial')
  } finally {
    await jobs.end()
  }
  assert.ok(id)
  if (process.env.IP_TEST_PACKS) {
    for (const engine of ['unity', 'godot']) {
      const source = await readFile(join(process.env.IP_TEST_PACKS, engine + '.zip'))
      const uploaded = await call('/api/v1/creator/uploads', source.toString('base64'), owner, true)
      const path = '/api/v1/creator/games/' + uploaded.id
      let parts
      await until(
        async () => {
          const project = await call(path, undefined, owner)
          const job = project.versions.find((v) => v.snapshot === uploaded.snapshot)?.optimization
          if (job?.state === 'failed') throw Error(engine + ' failed: ' + job.reason)
          parts = job?.parts
          return job?.state === 'done'
        },
        engine + ' optimization',
        450,
      )
      assert.ok(parts > 0)
      const identical = await page.evaluate(
        async ({ url, owner, encoded }) => {
          const result = await fetch(url, { headers: owner })
          if (!result.ok) return false
          const bytes = new Uint8Array(await result.arrayBuffer())
          const raw = atob(encoded)
          return bytes.length === raw.length && bytes.every((b, i) => b === raw.charCodeAt(i))
        },
        { url: path + '/' + uploaded.snapshot + '/original', owner, encoded: source.toString('base64') },
      )
      assert.ok(identical)
      console.log('PASS', engine, parts, 'parts, original ZIP unchanged')
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS HTTP IPv4, mobile page, game frame, WS 0/1, isolated logins, approval, ZIP upload and Chromium trial',
  )
} finally {
  await browser?.close()
  for (const child of children.reverse()) {
    if (child.pid && child.exitCode === null) {
      const ended = once(child, 'exit')
      child.kill()
      await ended
    }
  }
  database?.stop()
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}
