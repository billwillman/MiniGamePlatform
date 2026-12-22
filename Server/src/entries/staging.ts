import { runtimeMode, stagingOrigins, checkTestDatabase } from '../../deploy/environment.mjs'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { serve } from '@hono/node-server'
import { Directory } from '../modules/catalog/directory'
import { LocalStore } from '../infrastructure/local-store'
import { R2Store } from '../infrastructure/r2-store'
import { LocalMail } from '../infrastructure/local-mail'
import { StagingMail } from '../infrastructure/staging-mail'
import { Monitor } from '../infrastructure/monitor'
import { migrate, checkSchema } from '../infrastructure/postgres'
import { pruneExpired } from '../infrastructure/expiry'
import { OperatorAccess } from '../modules/publishing/access'
import { Publishing } from '../modules/publishing/service'
import { seed } from '../../db/seeds/samples'
import { applications } from './http'
import { createCreatorRoutes } from './creator'
import { Access } from '../modules/accounts/access'
import { Accounts } from '../modules/accounts/accounts'
import { roomRoutes } from './rooms'
import { peerRoutes } from './peers'
import { startLocalAlerts } from '../infrastructure/local-alerts'
import { playerRoutes } from './player'

function env(name: string) {
  const value = process.env['P9_' + name]?.trim()
  if (!value) throw Error('Missing P9_' + name)
  return value
}
function number(name: string, use: number, min: number, max: number) {
  const value = Number(process.env['P9_' + name] ?? use)
  if (!Number.isInteger(value) || value < min || value > max) throw Error('Invalid P9_' + name)
  return value
}
const dist = fileURLToPath(new URL('.', import.meta.url))
const local = process.argv.includes('--local')
const mode = runtimeMode(local)
const testing = mode === 'staging'
const testBuild = import.meta.env.VITE_IP_STAGING === '1'
if (testing !== testBuild) throw Error('Invalid staging build for this environment')
const disk = local || testing
if (testing) {
  if (import.meta.env.VITE_P50 !== '1') throw Error('Invalid staging build')
  process.umask(0o007)
}
const multiplayer = import.meta.env.VITE_MULTIPLAYER === '1'
const p20 = import.meta.env.VITE_PHASE === 'p20'
const next = p20 || import.meta.env.VITE_PHASE === 'p18'
const p50 = import.meta.env.VITE_P50 === '1'
const p39 = import.meta.env.VITE_P39 === '1'
const advanced = import.meta.env.VITE_NEXT === '1'
const phase = p50
  ? 'P50'
  : p39
    ? 'P39'
    : advanced
      ? 'P27'
      : multiplayer
        ? 'P19'
        : p20
          ? 'P20'
          : next
            ? 'P18'
            : 'P9'
const offline = process.argv.includes('--migrate')
const resetPassword = process.argv.includes('--reset-test-password')
if (resetPassword && (!testing || offline)) throw Error('Invalid mode for test password reset')
function connection() {
  const value = env('DATABASE_URL')
  try {
    return new URL(value)
  } catch {
    throw Error('Invalid P9_DATABASE_URL')
  }
}
const database = connection()
if (testing) checkTestDatabase(database)
if (
  !['postgresql:', 'postgres:'].includes(database.protocol) ||
  !database.password ||
  !database.username ||
  database.pathname.length < 2 ||
  (local && database.hostname !== '127.0.0.1')
)
  throw Error('Invalid P9_DATABASE_URL')
// Configure TLS ourselves. Prevent query parameters overriding certificate verification.
if ([...database.searchParams.keys()].some((key) => key !== 'sslmode'))
  throw Error('Unexpected database connection options')
database.search = ''
const max = number('POOL', 8, 2, 64)
const config: pg.ClientConfig = {
  connectionString: database.toString(),
  ssl: disk ? false : { rejectUnauthorized: true },
  connectionTimeoutMillis: 2500,
  statement_timeout: offline ? 60000 : 5000,
  idle_in_transaction_session_timeout: 10000,
  lock_timeout: offline ? 30000 : 2500,
}
const pool = new pg.Pool({ ...config, max, idleTimeoutMillis: 30000 })
const db = drizzle(pool)
const passwords =
  import.meta.env.VITE_IP_STAGING === '1' && testing
    ? new (await import('../modules/accounts/staging-passwords')).StagingPasswords(db)
    : undefined
const instance = offline || resetPassword ? 'migration' : env('INSTANCE')
if (!/^[a-zA-Z0-9_-]{1,40}$/.test(instance)) throw Error('Invalid instance name')
const monitor = new Monitor(pool, instance, number('MAX_ACTIVE', 128, 4, 512), max)
async function serveApp() {
  const port = number('LISTEN_PORT', 5390, 1024, next ? 65532 : 65533)
  const origins = testing
    ? stagingOrigins()
    : (next ? ['PLAYER', 'ADMIN', 'GAME', 'CREATOR'] : ['PLAYER', 'ADMIN', 'GAME']).map((kind) => {
        const value = env(kind + '_ORIGIN')
        const url = new URL(value)
        if (
          url.origin !== value ||
          (local ? url.hostname !== '127.0.0.1' || url.protocol !== 'http:' : url.protocol !== 'https:')
        )
          throw Error('Invalid public origin')
        return value
      })
  if (new Set(origins).size !== origins.length) throw Error('Separate origins required')
  const built = JSON.parse(await readFile(join(dist, 'origins.json'), 'utf8'))
  if (JSON.stringify(built) !== JSON.stringify(local ? ['', ''] : [origins[0], origins[2]]))
    throw Error('Invalid public origins for this build')
  const key = env('OPERATOR_KEY')
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid operator key')
  const store = disk
    ? new LocalStore(env('DATA'))
    : new R2Store(env('R2_ACCOUNT'), env('R2_BUCKET'), env('R2_ACCESS_KEY'), env('R2_SECRET_KEY'))
  const mail = testing
    ? null
    : new StagingMail(
        pool,
        local
          ? new LocalMail(join(env('DATA'), 'mail'))
          : { key: env('RESEND_KEY'), from: env('MAIL_FROM') },
        number('MAIL_PER_MINUTE', 20, 1, 10000),
      )
  await checkSchema(pool)
  if (
    testBuild &&
    testing &&
    !(await pool.query("SELECT 1 FROM platform_migrations WHERE name='0027-test-passwords.sql'"))
      .rowCount
  )
    throw Error('Apply migrations before starting the IP test site')
  if (
    next &&
    !(
      await pool.query('SELECT 1 FROM platform_migrations WHERE name=$1', [
        advanced
          ? '0019-studio.sql'
          : multiplayer
            ? '0015-rooms.sql'
            : p20
              ? '0014-wishes.sql'
              : '0013-preferences.sql',
      ])
    ).rowCount
  )
    throw Error('Apply migrations before starting ' + phase)
  if (
    p39 &&
    (
      await pool.query('SELECT name FROM platform_migrations WHERE name=ANY($1::text[])', [
        ['0020-product.sql', '0021-realtime.sql', '0022-local-services.sql'],
      ])
    ).rowCount !== 3
  )
    throw Error('Apply migrations before starting P39')
  if (
    p50 &&
    (
      await pool.query('SELECT name FROM platform_migrations WHERE name=ANY($1::text[])', [
        ['0023-identity.sql', '0024-creator.sql', '0025-games.sql', '0026-optimization.sql'],
      ])
    ).rowCount !== 4
  )
    throw Error('Apply migrations before starting P50')
  const publishing = new Publishing(db, store)
  const stagingAdmin =
    import.meta.env.VITE_IP_STAGING === '1' && testing
      ? new (await import('../modules/accounts/staging-admin')).StagingAdmin()
      : undefined
  const operator = new OperatorAccess(
    key,
    db,
    advanced ? process.env.P27_STAFF : undefined,
    stagingAdmin,
  )
  const access = next ? new Access(db, new Accounts(db, mail), operator) : undefined
  const directory = new Directory(db, true, true, true, true, p39)
  const player = playerRoutes(db, mail, origins[0], true, true, true, true, access, false, passwords)
  const online =
    multiplayer && access
      ? roomRoutes(pool, config, access, (reason) => monitor.alert(reason))
      : undefined
  if (online) player.api.route('/rooms', online.api)
  if (p39 && access && local) player.api.route('/peers', peerRoutes(pool, access))
  const stopAlerts = p39 && local ? startLocalAlerts(pool, instance) : undefined
  const apps = applications(
    publishing,
    operator,
    store,
    origins,
    player,
    true,
    directory,
    monitor,
    access
      ? {
          ...createCreatorRoutes(db, publishing, access, operator, origins, () =>
            directory.invalidate(),
          ),
          login: playerRoutes(db, mail, origins[3], false, false, false, true, access, true, passwords)
            .api,
        }
      : undefined,
    testing,
  )
  const cancel = pruneExpired(pool, true, true)
  const loopback = local || (testing && database.hostname === '127.0.0.1')
  const servers = apps.map((app, i) =>
    serve({ fetch: app.fetch, hostname: loopback ? '127.0.0.1' : '0.0.0.0', port: port + i }),
  )
  await Promise.all(servers.map((s) => (s.listening ? undefined : once(s, 'listening'))))
  console.log(phase + ' ready', instance)
  process.send?.('ready')
  let stopping = false
  async function stop() {
    if (stopping) return
    stopping = true
    monitor.drain()
    cancel()
    stopAlerts?.()
    await online?.stop()
    await Promise.all(
      servers.map(
        (s) =>
          new Promise<void>((resolve) => {
            const deadline = setTimeout(() => {
              if ('closeAllConnections' in s) s.closeAllConnections()
            }, 10000)
            s.close(() => {
              clearTimeout(deadline)
              resolve()
            })
          }),
      ),
    )
    await pool.end()
    if (process.connected) process.disconnect()
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  process.once('disconnect', stop)
  process.on('message', (message) => {
    if (message === 'stop') void stop()
  })
}
try {
  if (offline) {
    await migrate(
      pool,
      dist,
      disk
        ? async () => {
            const store = new LocalStore(env('DATA'))
            await store.setup()
            const service = new Publishing(db, store)
            if (next) service.enableChannels()
            await seed(pool, service, join(dist, 'samples'))
          }
        : undefined,
    )
    await pool.end()
    console.log(phase + ' schema ready')
  } else if (passwords && resetPassword) {
    await passwords.resetFromStdin()
    await pool.end()
    console.log('Test password updated. Sign in again on all devices.')
  } else await serveApp()
} catch (e) {
  // Print only an error class/code. Driver exceptions can include SQL parameters.
  const code = (e as NodeJS.ErrnoException).code
  const message =
    e instanceof Error &&
    /^(Invalid |Missing |Migration changed|Unexpected database|Apply migrations|Separate origins)/.test(
      e.message,
    )
      ? e.message
      : 'Check configuration, database and bindings'
  console.error(phase + ' startup failed', code ?? '', message)
  process.exit(1)
}
