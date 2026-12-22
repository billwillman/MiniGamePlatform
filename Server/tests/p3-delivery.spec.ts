import { readFile } from 'node:fs/promises'
import { expect, test, admin, player, cdn, fixture } from '../../Common/Tools/p1-test'
import { digest } from '../src/modules/publishing/archive'
import { ReleaseCache } from '../src/infrastructure/release-cache'

test('相同文件合并读取，容量淘汰、超载、坏数据和失败重试', async () => {
  const item = (n: number) => ({ hash: digest(Buffer.alloc(4, n)), size: 4 })
  let calls = 0
  const cache = new ReleaseCache(
    async (hash) => {
      calls++
      if (hash === item(9).hash) throw Error('read failed')
      if (hash === item(1).hash) return Buffer.alloc(4, 1)
      return Buffer.alloc(4, 2)
    },
    4,
    4,
    1,
  )
  const batch = Array.from({ length: 32 }, () => cache.get(item(1))!)
  expect(batch.filter((r) => r.source === 'shared')).toHaveLength(31)
  expect(cache.get(item(2))).toBeUndefined()
  await Promise.all(batch.map((r) => r.bytes))
  expect(calls).toBe(1)
  expect(cache.get(item(1))!.source).toBe('hit')
  await cache.get(item(2))!.bytes
  const again = cache.get(item(1))!
  expect(again.source).toBe('read')
  await again.bytes
  await expect(cache.get(item(9))!.bytes).rejects.toThrow('read failed')
  await expect(cache.get(item(8))!.bytes).rejects.toThrow('Released file changed')
  expect(await cache.get(item(2))!.bytes).toHaveLength(4)
})

test('发布后重验目录，热点资源并发分发，撤回后缓存不再可用', async ({ site, request }) => {
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  const index = player + '/catalog.json'
  const old = await request.get(index)
  const conditional = (etag: string) => ({ headers: { 'If-None-Match': etag } })
  expect((await request.get(index, conditional(old.headers().etag))).status()).toBe(304)
  const api = admin + '/api/v1/admin'
  const id = 'peak'
  const result = await request.post(api + '/uploads', {
    data: await fixture(id),
    headers: { ...headers, 'Content-Type': 'application/zip' },
  })
  const { snapshot, revision } = await result.json()
  const decide = (action: string, n: number) =>
    request.post(api + '/games/' + id + '/decision', {
      headers,
      data: { action, reviewed: true, revision: n, snapshot },
    })
  const url = cdn + '/games/' + id + '/' + snapshot + '/game.json'
  expect((await request.get(url)).status()).toBe(404)
  expect((await decide('publish', revision)).status()).toBe(200)
  const published = await request.get(index, conditional(old.headers().etag))
  expect(published.status()).toBe(200)
  expect(published.headers().etag).not.toBe(old.headers().etag)
  const now = performance.now()
  const results = await Promise.all(Array.from({ length: 32 }, () => request.get(url)))
  const ms = Math.round(performance.now() - now)
  const sources = results.map((r) => r.headers()['x-flipplay-cache'])
  for (const response of results) {
    expect(response.status()).toBe(200)
    expect((await response.json()).id).toBe(id)
  }
  expect(sources.filter((s) => s === 'read')).toHaveLength(1)
  expect(sources.filter((s) => s === 'shared' || s === 'hit')).toHaveLength(31)
  console.log(
    'P3 batch of 32 GETs in ms',
    ms,
    'read/shared/hit',
    ...['read', 'shared', 'hit'].map((k) => sources.filter((s) => s === k).length),
  )
  const verify = conditional(results[0].headers().etag)
  expect((await request.get(url, verify)).status()).toBe(304)
  expect((await decide('unpublish', revision + 1)).status()).toBe(200)
  expect((await request.get(url, verify)).status()).toBe(404)
  expect((await request.get(url)).status()).toBe(404)
  const withdrawn = await request.get(index, conditional(published.headers().etag))
  expect(withdrawn.status()).toBe(200)
  expect(await withdrawn.text()).not.toContain(snapshot)
})
