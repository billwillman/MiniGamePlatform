// Loopback-only demonstration. Keep this database separate from the developer's P27 data.
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { cluster } from './local.mjs'

const p50 = process.argv.includes('--p50')
const p39 = p50 || process.argv.includes('--p39')
const phase = p50 ? 'P50' : p39 ? 'P39' : 'P27'
const root = join(process.env.LOCALAPPDATA || homedir(), 'MiniGamePlatform', phase + '-Showcase')
await mkdir(root, { recursive: true, mode: 0o700 })
const entries = await readdir(root)
if (entries.length && !entries.includes('local-showcase'))
  throw Error('Choose an empty local showcase folder')
if (!entries.length) await writeFile(join(root, 'local-showcase'), phase + '\n', { flag: 'wx' })
const app = await cluster({
  root,
  port: p50 ? 6500 : p39 ? 5900 : 5700,
  pgPort: p50 ? 16500 : p39 ? 15900 : 15700,
  p27: true,
  p39,
  p50,
  constrained: false,
})
const [player, admin, , creator] = app.origins
const waitUntil = Date.now() + 150000
let stopped = false
async function stop() {
  if (!stopped) {
    stopped = true
    await app.stop()
  }
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
async function request(site, path, headers = {}, input) {
  const file = Buffer.isBuffer(input)
  const response = await fetch(site + path, {
    headers: {
      origin: site,
      ...headers,
      ...(input ? { 'content-type': file ? 'application/zip' : 'application/json' } : {}),
    },
    method: input ? 'POST' : 'GET',
    body: file ? input : JSON.stringify(input),
    signal: AbortSignal.timeout(30000),
  })
  const data = await response.json()
  if (!response.ok) throw Error(path + ' ' + response.status + ' ' + data.error)
  return { data, cookie: response.headers.get('set-cookie')?.split(';')[0] }
}
try {
  if (!entries.includes('prepared')) {
    const op = { authorization: 'Bearer ' + (await readFile(join(root, 'operator.key'), 'utf8')).trim() }
    const account = '/api/v1/player',
      studio = '/api/v1/creator',
      creators = '/api/v1/admin/operations/creators'
    async function signIn(site) {
      const { data: challenge } = await request(
        site,
        account + '/code',
        {},
        { email: 'studio@example.test' },
      )
      const code = await readFile(join(root, 'mail', challenge.file), 'utf8')
      const { data: identity, cookie } = await request(
        site,
        account + '/login',
        {},
        { id: challenge.id, code },
      )
      return { cookie, 'x-player': identity.player.id }
    }
    const applicant = await signIn(player)
    const { data: profile } = await request(player, account + '/profile', applicant)
    if (!['active', 'pending'].includes(profile.creator))
      await request(player, account + '/creator/apply', applicant, { reason: '本机引擎体验样例' })
    if (profile.creator !== 'active') {
      const { data } = await request(admin, creators, op)
      const row = data.items.find((r) => r.id === applicant['x-player'])
      if (!row) throw Error('Local author unavailable')
      await request(admin, creators + '/' + row.id, op, { revision: row.revision, status: 'active' })
    }
    await request(player, account + '/logout', applicant, {})
    const owner = await signIn(creator)
    const samples = p50
      ? 'Server/dist-p50/samples'
      : p39
        ? 'Server/dist-p39/samples'
        : 'Server/dist-p27/samples'
    const built = await readdir(samples)
    for (const id of [
      'skyline',
      'moonhop',
      'pulse',
      'sun-rally',
      'tide-rally',
      ...(p39 ? ['comet-dash'] : []),
      ...(p50 ? ['comet-drift'] : []),
    ]) {
      if (!built.includes(id + '.zip')) continue
      const path = studio + '/games/' + id
      const { data: v } = await request(
        creator,
        studio + '/uploads',
        owner,
        await readFile(join(samples, id + '.zip')),
      )
      const { data: p } = await request(creator, path, owner)
      if (p.channels.community) continue
      for (;;) {
        const { data: trial } = await request(creator, path + '/' + v.snapshot + '/checks', owner)
        if (trial.state === 'pass') break
        if (trial.state === 'failed' || Date.now() > waitUntil) throw Error('Inspect trial for ' + id)
        await wait(500)
      }
      await request(creator, path + '/decision', owner, {
        snapshot: v.snapshot,
        revision: p.revision,
        action: 'community',
      })
      console.log('Community sample ready', player + '/p/' + id)
    }
    await request(creator, account + '/logout', owner, {})
    await writeFile(join(root, 'prepared'), phase + '\n', { flag: 'wx' })
  }
  console.log('Local showcase', player, admin, creator)
} catch (error) {
  await stop()
  throw error
}
