import { test, expect, player, fixture, admin } from '../../Common/Tools/p1-test'
import { readFile } from 'node:fs/promises'
import type { Catalog } from '@mini/contracts'

test('同一目录页并发合并，发布后旧游标失效，草稿不触发失效', async ({ site, request }) => {
  const root = player + '/catalog.json'
  const api = admin + '/api/v1/admin'
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  const cold = root + '?limit=2'
  const t = performance.now()
  const replies = await Promise.all(Array.from({ length: 32 }, () => request.get(cold)))
  const elapsed = Math.round(performance.now() - t)
  const sources = replies.map((r) => r.headers()['x-flipplay-page'])
  const counts = ['query', 'shared', 'hit'].map((k) => sources.filter((s) => s === k).length)
  console.log('P4 concurrent 32, ms, query/shared/hit', elapsed, ...counts)
  expect(counts[0]).toBe(1)
  expect(counts[1] + counts[2]).toBe(31)
  const values = await Promise.all(replies.map((r) => r.text()))
  expect(new Set(values).size).toBe(1)
  const first: Catalog = JSON.parse(values[0])
  const next = cold + '&cursor=' + first.directory!.next
  expect(first.games).toHaveLength(2)
  expect((await request.get(next)).status()).toBe(200)
  expect((await request.get(next + '&q=abc')).status()).toBe(400)
  for (const params of [
    'limit=0',
    'limit=25',
    'cursor=bad',
    'ids=bad,!',
    'ids=abc,abc',
    'q=' + 'a'.repeat(49),
  ]) {
    expect((await request.get(root + '?' + params)).status()).toBe(400)
  }
  const id = 'p4-check'
  const upload = await request.post(api + '/uploads', {
    data: await fixture(id),
    headers: { ...headers, 'Content-Type': 'application/zip' },
  })
  const { snapshot, revision } = await upload.json()
  const post = (action: string, n: number) =>
    request.post(api + '/games/' + id + '/decision', {
      headers,
      data: { action, reviewed: true, snapshot, revision: n },
    })
  expect((await request.get(next)).status()).toBe(200)
  expect((await (await request.get(root + '?ids=' + id)).json()).games).toHaveLength(0)
  expect((await post('publish', revision)).status()).toBe(200)
  try {
    expect((await request.get(next)).status()).toBe(409)
    const updated = await request.get(cold, { headers: { 'If-None-Match': replies[0].headers().etag } })
    expect(updated.status()).toBe(200)
    expect((await (await request.get(root + '?q=P4-CHECK')).json()).games[0].snapshot).toBe(snapshot)
  } finally {
    expect((await post('unpublish', revision + 1)).status()).toBe(200)
  }
  expect((await (await request.get(root + '?q=P4-CHECK')).json()).games).toHaveLength(0)
})

test('搜索通配符作为普通文本，按类型或 ID 匹配，重启后分页仍可用', async ({ site, request }) => {
  const root = player + '/catalog.json?'
  for (const term of ['%', '_', '!', '不存在的条目']) {
    expect(
      (await (await request.get(root + 'q=' + encodeURIComponent(term))).json()).games,
    ).toHaveLength(0)
  }
  const typed = await (await request.get(root + 'q=' + encodeURIComponent('音乐节奏'))).json()
  expect(typed.games[0].manifest.id).toBe('rhythm')
  const one = await (await request.get(root + 'limit=1')).json()
  await site.restart()
  const two = await (await request.get(root + 'limit=1&cursor=' + one.directory.next)).json()
  expect(one.games[0].snapshot).not.toBe(two.games[0].snapshot)
})
