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
import { chromium } from '@playwright/test'
import pg from 'pg'
import { postgres } from '../../deploy/postgres.mjs'
import { stagingOrigins } from '../../deploy/environment.mjs'

const ip = '192.0.2.40'
const [player, admin, game, creator] = stagingOrigins(ip)
const loop = '127.0.0.2'
const host = '127.0.0.1'
const tester = '127.0.0.3'
const unlisted = '127.0.0.4'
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
function readyStatus(port, localAddress) {
  return new Promise((resolve, reject) => {
    const request = get(
      {
        hostname: loop,
        port,
        localAddress,
        agent: false,
        path: '/readyz',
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
    P9_MAIL_DIR: join(dir, 'mail'),
    STAGING_TRIAL_PROXY: 'http://' + loop + ':6510',
  }
  const entry = 'Server/dist-p50/staging.mjs'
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
      STAGING_CLIENT_IP: tester,
      STAGING_ADMIN_IP: host,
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
  for (const port of [6500, 6501, 6502, 6503]) {
    assert.equal(await readyStatus(port, tester), port === 6501 ? 403 : 200)
    assert.equal(await readyStatus(port, unlisted), 403)
  }
  console.log('PASS allowlist on all four sites, separate administrator port')
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('iframe')).some((f) => f.src.includes(':6502/games/')),
  )
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  await page.locator('#account').click()
  await page.locator('dialog input[type=email]').fill('copy-test@example.test')
  await page.getByRole('button', { name: '获取验证码' }).click()
  const mailbox = page.locator('.mail-file')
  const path = await mailbox.textContent()
  assert.match(path, /^\/srv\/mail\/[a-f0-9-]+\.txt$/)
  const copy = page.getByRole('button', { name: '复制文件路径' })
  const toast = page.locator('.social-toast')
  assert.equal(await page.evaluate(() => typeof navigator.clipboard), 'undefined')
  await copy.click()
  assert.equal(await toast.textContent(), '服务器文件路径已复制')
  await page.locator('dialog input[autocomplete=one-time-code]').evaluate((input) => {
    input.removeAttribute('maxlength')
    input.focus()
  })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+v' : 'Control+v')
  assert.equal(await page.locator('dialog input[autocomplete=one-time-code]').inputValue(), path)
  await page.evaluate(() => {
    document.execCommand = () => false
  })
  await copy.click()
  assert.equal(await toast.textContent(), '请长按或选中路径手动复制')
  assert.equal(await page.evaluate(() => getSelection().toString()), path)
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
  assert.equal(await toast.textContent(), '请长按或选中路径手动复制')
  await page.evaluate(() => {
    delete navigator.clipboard
  })
  await page.getByLabel('关闭面板').click()
  console.log('PASS HTTP clipboard paste and manual selection on failure or permission denial')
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
  async function login(name) {
    const pending = await call(root + '/code', { email: name + '@example.test' })
    assert.match(pending.file, /^[a-f0-9-]+\.txt$/)
    const code = await readFile(join(dir, 'mail', pending.file), 'utf8')
    return (await call(root + '/login', { id: pending.id, code })).player.id
  }
  const user = await login('player')
  await page.goto(creator)
  assert.ok(!(await call(root + '/me')).player)
  const author = await login('creator')
  const owner = { 'x-player': author }
  await call(root + '/creator/apply', { reason: 'IP staging verification' }, owner)
  await page.goto(admin)
  const ops = { authorization: 'Bearer ' + key }
  const creators = '/api/v1/admin/operations/creators'
  const row = (await call(creators, undefined, ops)).items.find((r) => r.id === author)
  await call(creators + '/' + author, { revision: row.revision, status: 'active' }, ops)
  await page.goto(player)
  assert.equal((await call(root + '/me')).player.id, user)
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
