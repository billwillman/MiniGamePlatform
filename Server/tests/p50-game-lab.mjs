import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cluster } from '../deploy/local.mjs'

// Both tests use the same loopback ports and are intentionally sequential.
export async function gameLab(root, { constrained = false } = {}) {
  const account = '/api/v1/player'
  const rooms = account + '/rooms/realtime/'
  async function call(site, path, actor = {}, body, expected = 200) {
    const zip = Buffer.isBuffer(body)
    const headers = { origin: site, ...actor }
    if (body !== undefined) headers['content-type'] = zip ? 'application/zip' : 'application/json'
    const resp = await fetch(site + path, {
      headers,
      method: body === undefined ? 'GET' : 'POST',
      body: zip ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(18000),
    })
    const data = await resp.text()
    assert.equal(resp.status, expected, path + ' ' + data.slice(0, 250))
    return JSON.parse(data)
  }
  async function login(site, name) {
    const { id, file } = await call(site, account + '/code', {}, { email: name + '@example.test' })
    const code = await readFile(join(root, 'mail', file), 'utf8')
    const resp = await fetch(site + account + '/login', {
      headers: { origin: site, 'content-type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({ id, code }),
    })
    assert.equal(resp.status, 200)
    return {
      cookie: resp.headers.get('set-cookie').split(';')[0],
      'x-player': (await resp.json()).player.id,
    }
  }
  const app = await cluster({
    root,
    port: 6630,
    pgPort: 16630,
    p27: true,
    p39: true,
    p50: true,
    constrained,
    overrides: { P9_MAIL_PER_MINUTE: '90' },
  })
  try {
    const [player, admin, , creator] = app.origins
    const ops = {
      authorization: 'Bearer ' + (await readFile(join(root, 'operator.key'), 'utf8')).trim(),
    }
    const applicant = await login(player, 'games-lab')
    await call(player, account + '/creator/apply', applicant, { reason: '独立引擎与游戏服务本地自测' })
    const authors = '/api/v1/admin/operations/creators'
    const author = (await call(admin, authors, ops)).items.find((a) => a.id === applicant['x-player'])
    await call(admin, authors + '/' + author.id, ops, { revision: author.revision, status: 'active' })
    const owner = await login(creator, 'games-lab')
    await call(creator, '/api/v1/creator/terms', owner, { version: 'lab-v1', accepted: true })
    return { app, account, rooms, player, admin, creator, login, owner, ops, call }
  } catch (error) {
    await app.stop()
    throw error
  }
}
