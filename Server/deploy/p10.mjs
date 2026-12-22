import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { cluster } from './local.mjs'
import { percentage } from './rollout.mjs'

const port = Number(process.env.P10_PORT ?? 5300)
const root = resolve(
  process.env.P10_DATA || join(process.env.LOCALAPPDATA || homedir(), 'MiniGamePlatform', 'P10'),
)
const rollout = { percent: percentage(process.env.P10_CANARY_PERCENT) }
const app = await cluster({ root, port, pgPort: Number(process.env.P10_PG_PORT ?? 55600), rollout })
console.log('P10 Player / Admin / Games', ...app.origins)
console.log('Device checks', app.origins[0] + '/?game=webgl&qa=1')
console.log('Read-only canary', rollout.percent + '%')
console.log('Operator key file', join(root, 'operator.key'))
let closing = false
async function stop() {
  if (closing) return
  closing = true
  await app.stop()
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
