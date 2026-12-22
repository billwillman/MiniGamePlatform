import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { unzipSync, zipSync } from 'fflate'

export async function testChannels({
  player,
  creator,
  admin,
  cdn,
  headers,
  owner,
  other,
  fixture = 'Server/dist-p18/samples/canvas-2d.zip',
}) {
  const id = 'creator-' + randomUUID()
  const root = '/api/v1/creator/games/' + id
  const files = unzipSync(await readFile(fixture))
  function archive(title, game = id) {
    const manifest = JSON.parse(Buffer.from(files['game.json']).toString())
    const entry = Buffer.from(JSON.stringify({ ...manifest, id: game, title }))
    return Buffer.from(zipSync({ ...files, 'game.json': entry, 'poster.png': files['cover.png'] }))
  }
  const cookie = (value) => ({ Cookie: typeof value === 'string' ? value : value.cookie })
  async function call(origin, path, auth, data, expected = 200) {
    const headers = { ...auth, Origin: origin }
    const file = Buffer.isBuffer(data)
    if (data !== undefined) headers['Content-Type'] = file ? 'application/zip' : 'application/json'
    const response = await fetch(origin + path, {
      headers,
      method: data === undefined ? 'GET' : 'POST',
      body: file ? data : JSON.stringify(data),
      signal: AbortSignal.timeout(20000),
    })
    const result = await response.json()
    if (!expected) return response.status
    assert.equal(response.status, expected, path + ' · ' + (result.error ?? ''))
    return result
  }
  const uploads = '/api/v1/creator/uploads'
  const upload = (file, actor = owner, status = 200) =>
    call(creator, uploads, cookie(actor), file, status)
  const c = (path, data, expected) => call(creator, root + path, cookie(owner), data, expected)
  const review = '/api/v1/admin/review/' + id
  const a = (path, data, expected) => call(admin, review + path, headers, data, expected)
  const show = (channel, status) =>
    call(player, '/api/v1/channels/' + channel + '/' + id, {}, undefined, status)
  const asset = async (path, status) => {
    const resp = await fetch(cdn + path, { signal: AbortSignal.timeout(5000) })
    assert.equal(resp.status, status, path)
    await resp.arrayBuffer()
  }
  await call(creator, root, {}, undefined, 401)
  await upload(Buffer.from('invalid'), owner, 422)
  await upload(archive('保留 ID', 'canvas-2d'), owner, 403)
  const first = archive('首版')
  const one = await upload(first)
  assert.equal((await upload(first)).duplicate, true)
  await upload(first, other, 403)
  await call(creator, root, cookie(other), undefined, 403)
  await call(creator, root + '/' + one.snapshot + '/preview', cookie(other), {}, 403)
  assert.ok((await call(creator, '/api/v1/creator/games', cookie(owner))).games.some((g) => g.id === id))
  async function waitCheck(v) {
    if (!fixture.includes('dist-p27/')) return
    for (let i = 0; i < 90; i++) {
      const result = await c('/' + v.snapshot + '/checks')
      if (result.state === 'pass') return
      if (result.state === 'failed') throw Error(JSON.stringify(result.history))
      await new Promise((done) => setTimeout(done, 500))
    }
    throw Error('Timed out waiting for trial')
  }
  await waitCheck(one)
  const grant = await c('/' + one.snapshot + '/preview', {})
  assert.ok(grant.media.includes('poster.png'))
  assert.ok(grant.url.startsWith(cdn + '/preview/'))
  await asset(new URL(grant.url).pathname, 200)
  const path = (channel, v) => '/' + channel + '/' + id + '/' + v.snapshot + '/cover.png'
  await asset(path('community', one), 404)
  await show('community', 404)
  await show('recommended', 404)
  await call(
    admin,
    '/api/v1/admin/games/' + id + '/decision',
    headers,
    { ...one, action: 'publish', reviewed: true },
    409,
  )
  let revision = one.revision
  const write = async (fn, action, v, status = 200, extra = {}) => {
    const result = await fn('/decision', { revision, action, snapshot: v.snapshot, ...extra }, status)
    if (status === 200) assert.equal(result.revision, ++revision)
    return result
  }
  const metadata = { description: '一起游玩', notes: '初版', cover: 'poster.png', trailer: '' }
  await write(c, 'metadata', one, 422, { metadata: { ...metadata, trailer: 'outside.mp4' } })
  await write(c, 'metadata', one, 200, { metadata })
  await write(c, 'submit', one, 409)
  await write(c, 'community', one)
  await write(c, 'metadata', one, 409, { metadata })
  await asset(path('community', one), 200)
  await asset(path('games', one), 404)
  assert.deepEqual((await show('community')).metadata, metadata)
  await write(c, 'submit', one)
  await write(c, 'approve', one, 400)
  await write(a, 'reject', one, 400)
  await write(a, 'reject', one, 200, { reason: '请确认内容' })
  assert.equal((await c('')).versions[0].rejection, '请确认内容')
  await write(c, 'submit', one)
  const duplicate = () => a('/decision', { revision, action: 'approve', snapshot: one.snapshot }, 0)
  assert.deepEqual((await Promise.all([duplicate(), duplicate()])).sort(), [200, 409])
  revision++
  await asset(path('games', one), 200)
  const two = await upload(archive('下一个版本'))
  assert.equal(two.revision, ++revision)
  const diff = await c('/compare?from=' + one.snapshot + '&to=' + two.snapshot)
  assert.deepEqual(diff.changed, ['game.json'])
  assert.ok(diff.fields.includes('title'))
  await waitCheck(two)
  await write(c, 'community', two)
  assert.equal((await show('community')).snapshot, two.snapshot)
  assert.equal((await show('recommended')).snapshot, one.snapshot)
  await asset(path('community', one), 404)
  await asset(path('games', two), 404)
  await write(a, 'rollback', two, 409)
  await write(c, 'submit', two)
  await write(c, 'cancel', two)
  await write(a, 'approve', two, 409)
  await write(c, 'submit', two)
  await write(a, 'approve', two)
  await write(a, 'rollback', one)
  await write(a, 'unlist', one)
  await show('recommended', 404)
  assert.equal((await show('community')).snapshot, two.snapshot)
  await write(a, 'block', one, 200, { reason: '停服检查' })
  await asset(path('community', two), 404)
  await write(c, 'community', one, 409)
  await write(a, 'restore', one)
  await show('community', 404)
  await write(c, 'community', one)
  await write(c, 'submit', one)
  await write(a, 'approve', one)
  await write(c, 'withdraw', one)
  assert.equal((await show('recommended')).snapshot, one.snapshot)
  await write(c, 'community', two)
  assert.equal((await show('community')).snapshot, two.snapshot)
  const audit = await a('/' + one.snapshot)
  assert.ok(audit.events.some((e) => e.action === 'block' && e.reason === '停服检查'))
  return { id }
}
