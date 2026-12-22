import pg from 'pg'
import { runtimeMode, stagingOrigins, checkTestDatabase } from './environment.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { startWorker, runTrial, serveTrials, launchTrialBrowser } from './trials.mjs'
import { optimizePackage, sha, Unsupported } from './engine-package.mjs'
import { LocalStore, R2Store } from '../dist-p50/optimizer.mjs'

export function startOptimizer(connectionString, origins, root, constrained) {
  return startWorker(new URL(import.meta.url), '--engine-worker', {
    connectionString,
    origins,
    root,
    constrained,
  })
}

// No DB locks are held during compression, object writes or browser playback.
async function claim(pool) {
  const {
    rows: [job],
  } = await pool.query(
    `WITH next AS (
   SELECT j.source FROM engine_jobs j JOIN studio_trials t ON t.snapshot=j.source
   WHERE ((j.state='queued' AND j.queued<=now()) OR (j.state IN ('working','testing') AND j.expires<now()))
     AND t.state IN ('pass','failed')
   ORDER BY j.queued LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
 UPDATE engine_jobs j SET state='working',tries=j.tries+1,lease=$1,
    expires=now()+interval '4 minutes',preview_files=null,preview_digest=null
 FROM next JOIN versions v ON v.snapshot=next.source JOIN studio_trials t ON t.snapshot=next.source
 JOIN studio_reports r ON r.snapshot=t.snapshot AND r.generation=t.generation
 WHERE j.source=next.source RETURNING j.source,j.lease,j.tries,j.engine,v.game,v.number,v.files,v.bytes,v.manifest,
 t.state trial,r.report,t.generation`,
    [randomUUID()],
  )
  return job
}

async function complete(pool, job, pack, { report, screenshot }) {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const {
      rows: [game],
    } = await db.query(
      `SELECT g.revision,g.live,
       (SELECT max(number) FROM versions WHERE game=g.id) latest
     FROM games g JOIN game_channels c ON g.id=c.game JOIN game_owners o ON o.game=g.id
     JOIN creator_profiles p ON p.owner=o.owner WHERE g.id=$1 AND NOT c.blocked AND p.status='active'
     FOR UPDATE OF g,c FOR SHARE OF p`,
      [job.game],
    )
    if (game?.latest !== job.number) throw new Unsupported('作品已更新或暂停，保留原包')
    const matched = await db.query(
      `SELECT j.source FROM engine_jobs j JOIN studio_trials t ON j.source=t.snapshot
     WHERE j.source=$1 AND j.lease=$2 AND j.state='testing' AND j.expires>now()
     AND t.state='pass' AND t.generation=$3 FOR UPDATE OF j,t`,
      [job.source, job.lease, job.generation],
    )
    if (!matched.rowCount) throw Error('Lease or baseline changed')
    const now = new Date().toISOString()
    await db.query(
      `INSERT INTO versions(snapshot,game,number,manifest,files,bytes,created) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [pack.snapshot, job.game, job.number + 1, job.manifest, pack.files, pack.bytes, now],
    )
    await db.query('UPDATE games SET revision=revision+1 WHERE id=$1', [job.game])
    await db.query(
      `INSERT INTO changes(game,revision,action,previous,target,created) VALUES($1,$2,'optimize',$3,$4,$5)`,
      [job.game, game.revision + 1, game.live, pack.snapshot, now],
    )
    // The versions trigger creates the new trial row. Save the exact candidate trial atomically.
    await db.query(
      `WITH passed AS (UPDATE studio_trials SET state='pass',screenshot=$2 WHERE snapshot=$1
     RETURNING snapshot,generation) INSERT INTO studio_reports(snapshot,generation,report)
     SELECT snapshot,generation,$3 FROM passed`,
      [pack.snapshot, screenshot, report],
    )
    await db.query(
      `UPDATE engine_jobs SET state='done',lease=null,expires=null,preview_digest=null,preview_files=null,
     result=$2,baseline=$3,optimized=$4,parts=$5,reason=null WHERE source=$1`,
      [job.source, pack.snapshot, job.report.bytes, report.bytes, pack.paths.length],
    )
    await db.query('COMMIT')
  } catch (e) {
    await db.query('ROLLBACK')
    throw e
  } finally {
    db.release()
  }
}

async function serve({
  connectionString,
  origins,
  root,
  constrained,
  sandbox = !root,
  heartbeat = () => {},
}) {
  const store = root
    ? new LocalStore(root)
    : new R2Store(
        ...['ACCOUNT', 'BUCKET', 'ACCESS_KEY', 'SECRET_KEY'].map((k) => process.env['P9_R2_' + k]),
      )
  const pool = new pg.Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
    ...(root ? {} : { ssl: { rejectUnauthorized: true } }),
  })
  pool.on('error', () => console.warn('Optimizer database unavailable'))
  let active = true,
    browser
  async function processJob(job) {
    try {
      if (job.tries > 3) throw new Unsupported('任务超时，请重试')
      if (job.trial !== 'pass' || !job.report.bytes)
        throw new Unsupported('原版试跑未通过，请检查 SDK 接入和启动文件后复测')
      const pack = await optimizePackage(pool, store, job)
      if (!active) throw Error('Closing')
      const token = 'opt-' + randomUUID()
      const testing = await pool.query(
        `UPDATE engine_jobs SET state='testing',preview_digest=$3,preview_files=$4
      WHERE source=$1 AND lease=$2 AND expires>now()`,
        [job.source, job.lease, sha(token), pack.files],
      )
      if (!testing.rowCount) return
      if (!browser?.isConnected()) browser = await launchTrialBrowser(sandbox)
      const result = await runTrial(
        browser,
        origins,
        origins[2] + '/preview/' + token + '/',
        job.manifest,
        constrained,
      )
      const { report, screenshot } = result
      const served = new Set(report.files.filter((f) => f.first && f.bytes > 0).map((f) => f.path))
      if (
        report.errors.length ||
        !report.resumed ||
        !report.interactiveMs ||
        !screenshot ||
        !pack.paths.every((p) => served.has(p))
      ) {
        console.warn('Candidate trial rejected', job.engine, report.errors, Array.from(served))
        throw new Unsupported('优化版试跑未通过，请使用原版或重试')
      }
      if (!(report.bytes > 0 && report.bytes < job.report.bytes))
        throw new Unsupported('首屏传输量未下降，继续使用原版')
      if (constrained && !job.report.constrained?.errors?.length && report.constrained?.errors?.length)
        throw new Unsupported('受限网络复测失败，请使用原版或重试')
      if (!active) throw Error('Closing')
      await complete(pool, job, pack, result)
    } catch (e) {
      const permanent = e instanceof Unsupported
      if (!permanent && active) console.warn('Optimizer attempt failed', job.engine, e.code || e.name)
      const retry = !permanent && job.tries < 3
      await pool.query(
        `UPDATE engine_jobs SET state=$3,queued=now()+interval '2 seconds'*tries,
      lease=null,expires=null,preview_digest=null,preview_files=null,reason=$4 WHERE source=$1 AND lease=$2`,
        [
          job.source,
          job.lease,
          retry ? 'queued' : 'failed',
          retry ? null : permanent ? e.message : '优化服务暂不可用，请稍后重试',
        ],
      )
    }
  }
  await pool.query('SELECT 1 FROM engine_jobs LIMIT 1')
  const running = (async () => {
    let idle = 200
    while (active) {
      try {
        const job = await claim(pool)
        heartbeat()
        if (job) {
          idle = 200
          await processJob(job)
          continue
        }
      } catch {
        console.warn('Engine worker waiting for database')
      }
      await wait(idle)
      idle = Math.min(2000, idle * 2)
    }
  })()
  return async () => {
    active = false
    await browser?.close().catch(() => {})
    await running
    if (browser?.isConnected()) await browser.close()
    await pool.end()
  }
}

// Separate deployment entry point. The HTTP process never launches a browser in production.
if (process.argv[2] === '--service') {
  const env = (key) => {
    const value = process.env['P9_' + key]?.trim()
    if (!value) throw Error('Missing P9_' + key)
    return value
  }
  const testing = runtimeMode() === 'staging'
  const database = new URL(env('DATABASE_URL'))
  if (testing) {
    checkTestDatabase(database)
    process.umask(0o007)
  }
  if (
    !['postgresql:', 'postgres:'].includes(database.protocol) ||
    !database.username ||
    !database.password ||
    [...database.searchParams.keys()].some((k) => k !== 'sslmode')
  )
    throw Error('Invalid PostgreSQL configuration')
  database.search = ''
  const origins = testing
    ? stagingOrigins()
    : ['PLAYER', 'ADMIN', 'GAME', 'CREATOR'].map((k) => env(k + '_ORIGIN'))
  if (
    !testing &&
    (new Set(origins).size !== 4 ||
      origins.some((v) => new URL(v).origin !== v || new URL(v).protocol !== 'https:'))
  )
    throw Error('Four distinct HTTPS origins required')
  if (!testing) for (const key of ['ACCOUNT', 'BUCKET', 'ACCESS_KEY', 'SECRET_KEY']) env('R2_' + key)
  const connectionString = database.toString()
  // Fail before leasing a creator job if the runtime cannot start a sandboxed browser.
  const probe = await launchTrialBrowser(true)
  await probe.close()
  let lastTrial = Date.now(),
    lastOptimizer = Date.now(),
    closing = false
  const stop = await serve({
    connectionString,
    root: testing ? env('DATA') : undefined,
    sandbox: true,
    origins,
    constrained: true,
    heartbeat: () => {
      lastOptimizer = Date.now()
    },
  })
  const stopTrials = await serveTrials(
    connectionString,
    origins,
    true,
    !testing,
    () => {
      lastTrial = Date.now()
    },
    true,
  )
  const health = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/readyz') return res.writeHead(404).end()
    const ready = !closing && Date.now() - lastTrial < 90000 && Date.now() - lastOptimizer < 250000
    res
      .writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ ready }))
  })
  health.listen(5395, '127.0.0.1')
  await once(health, 'listening')
  console.log('Trial and optimization queues ready')
  const close = async () => {
    if (closing) return
    closing = true
    health.close()
    await Promise.all([stop(), stopTrials()])
  }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
}
if (process.argv[2] === '--engine-worker' && process.send) {
  const [options] = await once(process, 'message')
  const stop = await serve(options)
  let closing = false
  async function close() {
    if (closing) return
    closing = true
    await stop()
    if (process.connected) process.disconnect()
  }
  process.once('message', close)
  process.once('disconnect', close)
  if (process.connected) process.send('ready')
  else await close()
}
