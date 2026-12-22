import { once } from 'node:events'
import { pruneExpired } from '../infrastructure/expiry'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { readFile, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { Directory } from '../modules/catalog/directory'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { serve } from '@hono/node-server'
import { LocalStore } from '../infrastructure/local-store'
import { OperatorAccess } from '../modules/publishing/access'
import { Publishing } from '../modules/publishing/service'
import { seed } from '../../db/seeds/samples'
import { applications } from './http'
import { playerRoutes } from './player'
import { LocalMail } from '../infrastructure/local-mail'

const p8 = process.argv.includes('--p8')
const p7 = p8 || process.argv.includes('--p7')
const p6 = p7 || process.argv.includes('--p6')
const p5 = p6 || process.argv.includes('--p5')
const p4 = p5 || process.argv.includes('--p4')
const p3 = p4 || process.argv.includes('--p3')
const p2 = p3 || process.argv.includes('--p2')
const phase = p8 ? 'P8' : p7 ? 'P7' : p6 ? 'P6' : p5 ? 'P5' : p4 ? 'P4' : p3 ? 'P3' : p2 ? 'P2' : 'P1'
const port = Number(
  process.env[phase + '_PORT'] ??
    (p8 ? 5280 : p7 ? 5270 : p6 ? 5260 : p5 ? 5250 : p4 ? 5220 : p3 ? 5200 : p2 ? 5190 : 5180),
)
if (!Number.isInteger(port) || port < 1024 || port > 65533) throw Error('Invalid server port')
const host = '127.0.0.1'
const origins = [0, 1, 2].map((n) => 'http://' + host + ':' + (port + n))
const root = resolve(
  process.env[phase + '_DATA'] || join(process.env.LOCALAPPDATA || homedir(), 'MiniGamePlatform', phase),
)
const dist = fileURLToPath(new URL('.', import.meta.url))
const store = new LocalStore(root)
await store.setup()
const keyFile = join(root, 'operator.key')
try {
  await writeFile(keyFile, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
}
const key = (await readFile(keyFile, 'utf8')).trim()
if (!/^[0-9a-f]{64}$/.test(key)) throw Error('Invalid operator.key')
const db = new PGlite(join(root, 'postgres'), p4 ? { extensions: { pg_trgm } } : {})
await db.exec(await readFile(join(dist, '0001-publishing.sql'), 'utf8'))
if (p2) await db.exec(await readFile(join(dist, '0002-player.sql'), 'utf8'))
if (p2) await db.exec(await readFile(join(dist, '0003-traffic.sql'), 'utf8'))
if (p4) await db.exec(await readFile(join(dist, '0004-directory.sql'), 'utf8'))
if (p6) await db.exec(await readFile(join(dist, '0005-recent.sql'), 'utf8'))
if (p7) await db.exec(await readFile(join(dist, '0006-challenge.sql'), 'utf8'))
if (p8) await db.exec(await readFile(join(dist, '0007-career.sql'), 'utf8'))
const cancelPrune = p2 ? pruneExpired(db, p7) : undefined
const database = drizzle(db)
const publishing = new Publishing(database, store)
await seed(db, publishing, join(dist, 'samples'))
const features = p2
  ? playerRoutes(database, new LocalMail(join(root, 'mail')), origins[0], p6, p7, p8)
  : undefined
const apps = applications(
  publishing,
  new OperatorAccess(key),
  store,
  origins,
  features,
  p3,
  p4 ? new Directory(database, p5, p6, p7, p8) : undefined,
)
const servers = apps.map((app, i) =>
  serve({ fetch: app.fetch, hostname: host, port: port + i }, () =>
    console.log(['Player', 'Admin', 'Games'][i], origins[i]),
  ),
)
// Test and embedding callers may send the first request as soon as import resolves.
await Promise.all(servers.map((server) => (server.listening ? undefined : once(server, 'listening'))))
console.log('Operator key file', keyFile)
export async function stop() {
  cancelPrune?.()
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((done) => {
          // A browser may leave a speculative connection open without sending a request.
          const drain = setTimeout(() => {
            if ('closeAllConnections' in server) server.closeAllConnections()
          }, 2000)
          server.close(() => {
            clearTimeout(drain)
            done()
          })
        }),
    ),
  )
  await db.close()
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
