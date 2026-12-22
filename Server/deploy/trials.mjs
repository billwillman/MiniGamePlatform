import { fork } from 'node:child_process'
import { once } from 'node:events'
import { chromium } from '@playwright/test'
import pg from 'pg'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { firstScreenQuality } from '../src/modules/publishing/trial-quality.mjs'

// Do not inherit database, mail or object-store credentials in the browser process.
export function launchTrialBrowser(production) {
  if (!production) return chromium.launch({ timeout: 10000 })
  const env = Object.fromEntries(
    [
      'HOME',
      'LANG',
      'PATH',
      'TMPDIR',
      'XDG_RUNTIME_DIR',
      'SystemRoot',
      'TEMP',
      'TMP',
      'USERPROFILE',
      'LOCALAPPDATA',
    ]
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]]),
  )
  // Keep trial URLs identical to the browser's IP origins without requiring public-IP
  // hairpin routing from a CVM. Only the internal Caddy trial listener accepts these requests.
  const proxy =
    process.env.APP_ENV === 'staging'
      ? { server: process.env.STAGING_TRIAL_PROXY || 'http://caddy:6510' }
      : undefined
  return chromium.launch({ env, proxy, chromiumSandbox: true, timeout: 45000 })
}

export const constrainedProfile = Object.freeze({
  downloadKbps: 5000,
  uploadKbps: 1000,
  latencyMs: 140,
  cpuSlowdown: 4,
})

export async function inspectTrial(browser, origins, url, manifest, profile) {
  const viewport =
    manifest.orientation === 'landscape' ? { width: 844, height: 390 } : { width: 390, height: 844 }
  const ctx = await browser.newContext({ viewport, isMobile: true, hasTouch: true, locale: 'zh-CN' })
  const page = await ctx.newPage()
  const errors = new Set(),
    files = [],
    pending = [],
    requests = new Map()
  let beforeReady = true,
    bytes = 0,
    count = 0,
    screenshot
  const report = { device: 'Chromium · 触控模拟', viewport, files }
  const watchdog = setTimeout(() => void ctx.close().catch(() => {}), 24000)
  const name = (r) => r.url().slice(url.length).split('?')[0].slice(0, 180) || 'index.html'
  try {
    await ctx.route('**/*', (r) => {
      const target = r.request().url()
      if (!target.startsWith(origins[3] + '/')) return r.abort()
      return r.continue()
    })
    await page.goto(origins[3] + '/trial.html', { timeout: 5000 })
    if (profile) {
      const session = await ctx.newCDPSession(page)
      await session.send('Network.enable')
      await session.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: profile.latencyMs,
        downloadThroughput: profile.downloadKbps * 125,
        uploadThroughput: profile.uploadKbps * 125,
      })
      await session.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuSlowdown })
      report.profile = profile
    }
    await ctx.unrouteAll({ behavior: 'wait' })
    await ctx.route('**/*', (r) =>
      r.request().url().startsWith(url) && ++count <= 600 ? r.continue() : r.abort(),
    )
    page.on('request', (r) => {
      if (r.url().startsWith(url)) requests.set(r, beforeReady)
    })
    page.on('requestfailed', (r) => {
      if (requests.has(r)) errors.add(name(r) + ' · 请求失败 ' + r.failure()?.errorText)
    })
    page.on('response', (r) => {
      if (r.url().startsWith(url) && r.status() >= 400)
        errors.add(name(r.request()) + ' · HTTP ' + r.status())
    })
    page.on('pageerror', (e) => {
      errors.add('脚本运行异常 · ' + e.name)
    })
    page.on('requestfinished', (r) => {
      if (!requests.has(r)) return
      pending.push(
        r
          .sizes()
          .then((size) => {
            const n = size.responseBodySize
            if (requests.get(r)) bytes += n
            files.push({ path: name(r), bytes: n, first: requests.get(r) })
          })
          .catch(() => errors.add(name(r) + ' · 请求计量失败')),
      )
    })
    await page.evaluate((game) => window.trialStart(game), { ...manifest, url })
    const until = async (key, timeout) => {
      await page.waitForFunction(
        (k) => {
          const data = document.querySelector('main').dataset
          return data[k] || data.error
        },
        key,
        { timeout },
      )
      const data = await page.locator('main').evaluate((el) => ({ ...el.dataset }))
      if (data.error) throw Error('session')
      return Number(data[key])
    }
    report.readyMs = await until('ready', 9300)
    beforeReady = false
    await page.touchscreen.tap(viewport.width / 2, viewport.height / 2)
    report.interactiveMs = await until('drawn', 4500)
    await page.evaluate(() => window.trialPause(true))
    await wait(160)
    await page.evaluate(() => window.trialPause(false))
    report.resumed = !!(await until('resumed', 4500))
  } catch {
    errors.add(
      !report.readyMs
        ? '启动超时或 SDK 未就绪'
        : !report.interactiveMs
          ? '触控接管未响应'
          : '恢复后未收到游戏状态',
    )
  } finally {
    screenshot = await page
      .screenshot({ type: 'jpeg', quality: 68, timeout: 1800 })
      .catch(() => undefined)
    await Promise.allSettled(pending)
    clearTimeout(watchdog)
    await ctx.close().catch(() => {})
  }
  if ([...requests.values()].filter(Boolean).length !== files.filter((f) => f.first).length)
    errors.add('首屏资源未完整加载')
  return {
    report: { ...report, bytes, warning: bytes > 4 * 1024 * 1024, errors: [...errors].slice(0, 24) },
    screenshot,
  }
}

export async function runTrial(browser, origins, url, manifest, constrained = false) {
  const trial = await inspectTrial(browser, origins, url, manifest)
  if (!constrained) return trial
  const report = trial.report
  report.quality = firstScreenQuality(report.bytes)
  report.warning = report.quality === 'warning' || report.quality === 'over'
  if (!report.errors.length) {
    // A second context has an independent cache. Never substitute partial
    // transfers from a timed-out slow run for the complete cold measurement.
    try {
      const { report: slow } = await inspectTrial(browser, origins, url, manifest, constrainedProfile)
      const { files, ...summary } = slow
      report.constrained = { ...summary, requests: files.length }
    } catch {
      report.constrained = { errors: ['受限试跑服务异常，请复测'] }
    }
  }
  return trial
}

// Browser startup and report processing must not block the HTTP gateway event loop.
export async function startTrials(connectionString, origins, { constrained = false } = {}) {
  return startWorker(new URL(import.meta.url), '--studio-worker', {
    connectionString,
    origins,
    constrained,
  })
}
export async function startWorker(url, flag, options) {
  const child = fork(url, [flag], { execArgv: [], windowsHide: true })
  const closed = once(child, 'exit').catch(() => [])
  const stop = async () => {
    if (child.connected) child.send('stop', () => {})
    const timer = setTimeout(() => child.kill(), 18000)
    await closed
    clearTimeout(timer)
  }
  const abort = AbortSignal.timeout(12000)
  try {
    const ready = once(child, 'message', { signal: abort })
    child.send(options)
    const [message] = await Promise.race([ready, closed])
    if (message !== 'ready') throw Error('Trial process failed to start')
    return stop
  } catch (error) {
    await stop()
    throw error
  }
}

if (process.argv[2] === '--studio-worker' && process.send) {
  const [{ connectionString, origins, constrained }] = await once(process, 'message')
  const stop = await serveTrials(connectionString, origins, constrained)
  let closing = false
  const finish = async () => {
    if (closing) return
    closing = true
    await stop()
    if (process.connected) process.disconnect()
  }
  process.once('disconnect', finish)
  process.once('message', finish)
  if (process.connected) process.send('ready')
  else await finish()
}

export async function serveTrials(
  connectionString,
  origins,
  constrained,
  tls = false,
  heartbeat = () => {},
  sandbox = tls,
) {
  const pool = new pg.Pool({
    connectionString,
    ...(tls ? { ssl: { rejectUnauthorized: true } } : {}),
    max: 2,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  })
  pool.on('error', () => console.warn('Studio database unavailable'))
  let browser,
    active = true
  async function run() {
    const lease = randomUUID()
    const {
      rows: [job],
    } = await pool.query(
      `WITH job AS (
      SELECT snapshot FROM studio_trials WHERE state='queued' OR (state='running' AND expires<now())
      ORDER BY queued LIMIT 1 FOR UPDATE SKIP LOCKED)
      UPDATE studio_trials t SET state='running',lease=$1,expires=now()+$2::interval,tries=tries+1
      FROM job,versions v WHERE t.snapshot=job.snapshot AND v.snapshot=t.snapshot
      RETURNING t.snapshot,t.generation,t.tries,v.game,v.manifest`,
      [lease, constrained ? '75 seconds' : '45 seconds'],
    )
    if (!job) return false
    const token = randomUUID(),
      digest = createHash('sha256').update(token).digest('hex')
    let output = { report: { errors: ['试跑服务异常，请检查浏览器后复测'] } }
    try {
      if (job.tries <= 3) {
        await pool.query('INSERT INTO preview_grants(digest,game,snapshot) VALUES($1,$2,$3)', [
          digest,
          job.game,
          job.snapshot,
        ])
        if (!browser?.isConnected()) browser = await launchTrialBrowser(sandbox)
        if (active)
          output = await runTrial(
            browser,
            origins,
            origins[2] + '/preview/' + token + '/',
            job.manifest,
            constrained,
          )
      }
    } catch {
      console.warn('Studio browser unavailable')
    } finally {
      await pool.query('DELETE FROM preview_grants WHERE digest=$1', [digest])
    }
    if (active)
      await pool.query(
        `WITH done AS (
      UPDATE studio_trials SET state=$4,screenshot=$5,lease=null,expires=null
      WHERE snapshot=$1 AND generation=$2 AND lease=$3 AND expires>now() RETURNING snapshot,generation)
      INSERT INTO studio_reports(snapshot,generation,report) SELECT snapshot,generation,$6 FROM done`,
        [
          job.snapshot,
          job.generation,
          lease,
          output.report.errors.length ? 'failed' : 'pass',
          output.screenshot,
          output.report,
        ],
      )
    return true
  }
  const loop = (async () => {
    while (active) {
      try {
        const busy = await run()
        heartbeat()
        if (!busy) await wait(550)
      } catch {
        if (active) {
          console.warn('Studio queue retry')
          await wait(1500)
        }
      }
    }
  })()
  return async () => {
    active = false
    await browser?.close()
    await loop
    await browser?.close()
    await pool.end()
  }
}
