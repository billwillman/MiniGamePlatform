import { readFile } from 'node:fs/promises'
import { zipSync, unzipSync } from 'fflate'
import { test, expect, fixture, player, admin, cdn } from '../../Common/Tools/p1-test'
import type { Catalog, Decision } from '@mini/contracts'

test('运营权限、坏包、内容去重、草稿隔离、并发冲突和发布缓存', async ({ request, site }) => {
  const api = admin + '/api/v1/admin'
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  const upload = (data: Buffer) =>
    request.post(api + '/uploads', { data, headers: { ...headers, 'Content-Type': 'application/zip' } })
  const catalog = async (): Promise<Catalog> => (await request.get(player + '/api/v1/catalog')).json()
  const before = await catalog()
  const data = await fixture('review')
  const post = (data: Decision) => request.post(api + '/games/review/decision', { headers, data })
  expect((await request.get(api + '/games')).status()).toBe(401)
  for (const path of ['/uploads', '/games/review/decision', '/games/review/x/preview'])
    expect((await request.post(api + path)).status()).toBe(401)
  expect((await request.get(player + '/api/v1/admin/games')).status()).toBe(404)
  const files = unzipSync(data)
  for (const bad of [
    Buffer.from('damaged'),
    Buffer.from(zipSync({ 'game.json': files['game.json'] })),
    Buffer.from(zipSync({ ...files, 'game.json': Buffer.from('{}') })),
    Buffer.from(zipSync({ ...files, 'COVER.PNG': files['cover.png'] })),
    Buffer.from(
      zipSync({ ...files, 'index.html': Buffer.from('<script src="./missing.js"></script>') }),
    ),
  ]) {
    expect((await upload(bad)).status()).toBe(422)
  }
  const large = Buffer.from(zipSync({ ...files, 'large.js': Buffer.alloc(8 * 1024 * 1024 + 1) }))
  expect((await upload(large)).status()).toBe(413)
  const { revision, snapshot } = await (await upload(data)).json()
  expect((await (await upload(data)).json()).duplicate).toBe(true)
  const asset = cdn + '/games/review/' + snapshot + '/cover.png'
  expect((await request.get(asset)).status()).toBe(404)
  expect((await post({ revision, snapshot, action: 'rollback' })).status()).toBe(409)
  expect((await post({ revision, snapshot, action: 'publish' })).status()).toBe(400)
  expect(await catalog()).toEqual(before)
  const publish = () => post({ revision, snapshot, action: 'publish', reviewed: true })
  expect((await Promise.all([publish(), publish()])).map((res) => res.status()).sort()).toEqual([
    200, 409,
  ])
  const live = await request.get(asset)
  expect(live.status()).toBe(200)
  expect(live.headers()['cache-control']).toContain('must-revalidate')
  const revalidate = () => request.get(asset, { headers: { 'If-None-Match': live.headers().etag } })
  expect((await revalidate()).status()).toBe(304)
  expect((await post({ revision: revision + 1, snapshot, action: 'unpublish' })).status()).toBe(200)
  expect((await revalidate()).status()).toBe(404)
  expect(await catalog()).toEqual(before)
})
