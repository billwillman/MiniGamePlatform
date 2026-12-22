import { runtimeMode } from './environment.mjs'
import { fork, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { postgres } from './postgres.mjs'
import { gateway } from './gateway.mjs'

export async function cluster({
  root,
  port,
  pgPort,
  overrides = {},
  rollout,
  p50 = process.env.P50_TEST === '1',
  p39 = p50 || process.env.P39_TEST === '1',
  p27 = p39,
  instances = 2,
  trials = p27 && !rollout,
  constrained = p39 && process.env.P39_TEST !== '1',
  p19 = p27,
  p20 = p19,
  next = p20,
}) {
  runtimeMode(true)
  if (!Number.isInteger(port) || port < 1024 || port > 65424) throw Error('Invalid P9_PORT')
  if (
    !Number.isInteger(instances) ||
    instances < 1 ||
    instances > 8 ||
    (rollout && instances !== 2) ||
    port + 100 + Math.max(instances, 3) * 4 > 65536
  )
    throw Error('Invalid stable instance count or port')
  const nodes = []
  const origins = (next ? [0, 1, 2, 3] : [0, 1, 2]).map((i) => 'http://127.0.0.1:' + (port + i))
  const pg = await postgres(root, pgPort)
  let stopGateway, stopTrials, stopOptimizer, referee
  async function shutdown(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const done = once(child, 'exit')
    if (child.connected) child.send('stop')
    const timer = setTimeout(() => child.kill(), 14000)
    try {
      await done
    } finally {
      clearTimeout(timer)
    }
  }
  async function stop() {
    await stopOptimizer?.()
    await stopTrials?.()
    await referee?.stop()
    await stopGateway?.()
    await Promise.all(nodes.map(shutdown))
    pg.stop()
  }
  try {
    const file = join(root, 'operator.key')
    try {
      await writeFile(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
    const key = (await readFile(file, 'utf8')).trim()
    const env = {
      ...process.env,
      ...overrides,
      P9_OPERATOR_KEY: key,
      P9_DATABASE_URL: pg.url,
      P9_DATA: root,
      P9_PLAYER_ORIGIN: origins[0],
      P9_ADMIN_ORIGIN: origins[1],
      P9_GAME_ORIGIN: origins[2],
      P9_CREATOR_ORIGIN: origins[3] ?? '',
    }
    if (p27) {
      const staff = []
      for (const role of ['reviewer', 'moderator', 'analyst']) {
        const path = join(root, role + '.key')
        try {
          await writeFile(path, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
        }
        staff.push({ id: 'local-' + role, role, key: (await readFile(path, 'utf8')).trim() })
      }
      env.P27_STAFF = overrides.P27_STAFF ?? JSON.stringify(staff)
    }
    const entry = p50
      ? 'Server/dist-p50/staging.mjs'
      : p39
        ? 'Server/dist-p39/staging.mjs'
        : p27
          ? 'Server/dist-p27/staging.mjs'
          : p19
            ? 'Server/dist-p19/staging.mjs'
            : p20
              ? 'Server/dist-p20/staging.mjs'
              : next
                ? 'Server/dist-p18/staging.mjs'
                : 'Server/dist/staging.mjs'
    const migrate = () =>
      execFileSync(process.execPath, [entry, '--local', '--migrate'], {
        env,
        stdio: 'inherit',
        timeout: 90000,
        windowsHide: true,
      })
    migrate()
    async function start(i, url = pg.url, data = root) {
      const base = port + 100 + i * origins.length
      const child = fork(entry, ['--local'], {
        windowsHide: true,
        execArgv: [],
        env: {
          ...env,
          P9_DATA: data,
          P9_INSTANCE: 'node-' + (i + 1),
          P9_DATABASE_URL: url,
          P9_LISTEN_PORT: String(base),
        },
      })
      child.base = base
      nodes[i] = child
      await new Promise((ok, fail) => {
        const timeout = setTimeout(() => fail(Error('P9 instance timeout')), 20000)
        const failStart = () => {
          clearTimeout(timeout)
          fail(Error('P9 instance failed'))
        }
        child.once('exit', failStart)
        child.once('message', (msg) => {
          clearTimeout(timeout)
          child.off('exit', failStart)
          if (msg === 'ready') ok()
          else failStart()
        })
      })
    }
    if (p39) referee = await (await import('./realtime.mjs')).startReferee(entry, pg.url, origins[0])
    for (let i = 0; i < instances; i++) await start(i)
    if (rollout) await start(2)
    stopGateway = await gateway(port, nodes, rollout, origins.length, p20, p19, p27, referee, p50)
    if (trials)
      stopTrials = await (await import('./trials.mjs')).startTrials(pg.url, origins, { constrained })
    if (p50 && trials)
      stopOptimizer = await (
        await import('./optimization.mjs')
      ).startOptimizer(pg.url, origins, root, constrained)
    return { origins, nodes, pg, start, shutdown, stop, migrate, referee }
  } catch (e) {
    await stop()
    throw e
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const p50 = process.argv.includes('--p50')
  const p39 = p50 || process.argv.includes('--p39')
  const p27 = p39 || process.argv.includes('--p27')
  const p19 = p27 || process.argv.includes('--p19')
  const p20 = p19 || process.argv.includes('--p20')
  const next = p20 || process.argv.includes('--p18')
  const phase = p50 ? 'P50' : p39 ? 'P39' : p27 ? 'P27' : p19 ? 'P19' : p20 ? 'P20' : next ? 'P18' : 'P9'
  const root = resolve(
    process.env[phase + '_DATA'] ||
      join(process.env.LOCALAPPDATA || homedir(), 'MiniGamePlatform', phase),
  )
  const app = await cluster({
    root,
    p39,
    p50,
    instances: p39 ? Number(process.env[phase + '_INSTANCES'] ?? 2) : 2,
    next,
    p27,
    p19,
    p20,
    port: Number(
      process.env[phase + '_PORT'] ??
        (p50 ? 6500 : p39 ? 5900 : p27 ? 5700 : p19 ? 5530 : p20 ? 5500 : next ? 5480 : 5290),
    ),
    pgPort: Number(
      process.env[phase + '_PG_PORT'] ??
        (p50 ? 16500 : p39 ? 15900 : p27 ? 15700 : p19 ? 15523 : p20 ? 15520 : next ? 15518 : 55590),
    ),
  })
  console.log(next ? 'Player / Admin / Games / Creator' : 'Player / Admin / Games', ...app.origins)
  console.log('Operator key file', join(root, 'operator.key'))
  let stopping = false
  async function stop() {
    if (stopping) return
    stopping = true
    await app.stop()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
