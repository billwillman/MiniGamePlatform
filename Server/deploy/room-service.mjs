import { createServer } from 'node:http'
import { once } from 'node:events'
import { startReferee } from './realtime.mjs'

import { runtimeMode, stagingOrigins, checkTestDatabase } from './environment.mjs'
const testing = runtimeMode() === 'staging'
const origin = testing ? stagingOrigins()[0] : process.env.P9_PLAYER_ORIGIN
const db = new URL(process.env.P9_DATABASE_URL)
if (testing) checkTestDatabase(db)
if (
  !origin ||
  new URL(origin).origin !== origin ||
  (!testing && new URL(origin).protocol !== 'https:') ||
  !['postgres:', 'postgresql:'].includes(db.protocol) ||
  !db.username ||
  !db.password ||
  [...db.searchParams.keys()].some((k) => k !== 'sslmode')
)
  throw Error('Invalid room service configuration')
db.search = ''
// One owner for each shard. HTTP replicas must never start a second copy of the arena.
const referee = await startReferee('Server/dist-p50/staging.mjs', db.toString(), origin, !testing)
let closing = false
const server = createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/readyz') return res.writeHead(404).end()
  const ready = !closing && referee.stats().every((s) => s.online)
  res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ready }))
})
referee.attach(server)
server.listen(5394, testing && db.hostname === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0')
await once(server, 'listening')
async function stop() {
  if (closing) return
  closing = true
  server.close()
  await referee.stop()
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
console.log('Realtime room shards ready')
