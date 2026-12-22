import { WebSocketServer } from 'ws'
import pg from 'pg'
import { laneShard } from '../modules/rooms/realtime-rules'
import { Comet, type Checkpoint } from '../modules/rooms/comet'
import { redeem } from '../modules/rooms/realtime'
import type { RealtimeCommand } from '@mini/contracts'

const origin = process.env.P9_PLAYER_ORIGIN
if (!origin || !process.env.P9_DATABASE_URL) throw Error('Missing referee configuration')
const pool = new pg.Pool({
  connectionString: process.env.P9_DATABASE_URL,
  ...(process.env.P9_REFEREE_TLS === '1' ? { ssl: { rejectUnauthorized: true } } : {}),
  max: 6,
  connectionTimeoutMillis: 2500,
  statement_timeout: 2500,
})
pool.on('error', () => console.error('Referee database disconnected'))
if (process.env.P9_REFEREE_TLS === '1') await pool.query('SELECT 1')
const distributed = import.meta.env.VITE_P50 === '1' && process.env.P50_SHARD !== undefined
const shard = Number(process.env.P50_SHARD)
const arena = new Comet(
  pool,
  distributed
    ? (code, state) => {
        if (process.connected) process.send?.({ code, state })
      }
    : undefined,
)
if (distributed) {
  const records = await new Promise<Checkpoint[]>((resolve) =>
    process.once('message', (message) => resolve(Array.isArray(message) ? message : [])),
  )
  await arena.restore(records)
}
const server = new WebSocketServer({
  port: 0,
  host: '127.0.0.1',
  path: '/',
  maxPayload: 512,
  perMessageDeflate: false,
})
server.on('listening', () => {
  const address = server.address()
  if (typeof address === 'object' && address) process.send?.(address.port)
})
let pending = 0
server.on('connection', (ws, req) => {
  ws.on('error', () => ws.terminate())
  if (req.headers.origin !== origin || server.clients.size > 2048 || pending >= 64) return ws.close(4429)
  const timeout = setTimeout(() => ws.terminate(), 5000)
  ws.once('close', () => clearTimeout(timeout))
  let issued = false
  let handle: ((command: RealtimeCommand) => void) | undefined
  let last = performance.now(),
    credits = 12
  ws.on('message', async (data, binary) => {
    const now = performance.now()
    credits = Math.min(12, credits + (now - last) * 0.035) - 1
    last = now
    if (binary || credits < 0) return ws.close(4429)
    let input
    try {
      input = JSON.parse(data.toString())
    } catch {
      return ws.close(4400)
    }
    if (handle) return handle(input)
    if (issued || pending >= 64) return ws.close(4429)
    issued = true
    pending++
    try {
      const grant = await redeem(pool, input?.ticket)
      clearTimeout(timeout)
      if (ws.readyState !== ws.OPEN) return
      if (!grant || (distributed && laneShard(grant.spec) !== shard)) return ws.close(4403)
      handle = arena.enter(ws, grant, input.open) || undefined
    } catch {
      ws.close(1011)
    } finally {
      pending--
    }
  })
})
const ticks = setInterval(() => arena.step(performance.now()), 8)
const audit = setInterval(() => void arena.audit(), 3000)
let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  clearInterval(ticks)
  clearInterval(audit)
  for (const ws of server.clients) ws.terminate()
  server.close()
  await pool.end()
  if (process.connected) process.disconnect()
}
process.on('message', (message) => {
  if (message === 'stop') void stop()
})
process.once('disconnect', () => void stop())
