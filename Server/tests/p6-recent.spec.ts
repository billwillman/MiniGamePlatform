import { readFile } from 'node:fs/promises'
import type { APIRequestContext } from '@playwright/test'
import { test, expect, player, admin, mailCode, fixture } from '../../Common/Tools/p1-test'
import { isRecentPage, recentLimit, type RecentPage } from '../../Common/Contracts/src'

const base = player + '/api/v1/player',
  list = base + '/recent'
async function login(client: APIRequestContext, key: string, email: string) {
  const challenge = await (await client.post(base + '/code', { data: { email } })).json()
  const r = await client.post(base + '/login', {
    data: { id: challenge.id, code: await mailCode(key, challenge.file) },
  })
  expect(r.status()).toBe(200)
  return (await r.json()).player.id as string
}
async function read(client: APIRequestContext): Promise<RecentPage> {
  const res = await client.get(list)
  expect(res.status()).toBe(200)
  expect(res.headers()['cache-control']).toContain('no-store')
  const body = await res.json()
  expect(isRecentPage(body)).toBe(true)
  return body
}
async function start(client: APIRequestContext, id: string, snapshot: string) {
  const r = await client.post(base + '/games/' + id + '/runs', { data: { snapshot } })
  expect(r.status()).toBe(200)
  return (await r.json()).id as string
}

test('多账号并发读取和重复开局按用户与游戏隔离，旧移除请求不覆盖新局', async ({
  playwright,
  request,
  site,
}) => {
  expect((await request.get(list)).status()).toBe(401)
  const catalog = await (await request.get(player + '/catalog.json?ids=canvas-2d')).json()
  expect(catalog.recent).toBe(1)
  const game = 'canvas-2d',
    snapshot = catalog.games[0].snapshot
  const clients = await Promise.all(Array.from({ length: 4 }, () => playwright.request.newContext()))
  try {
    const actors = await Promise.all(
      clients.map((c, i) => login(c, site.keyFile, 'recent-' + i + '@example.test')),
    )
    const first = clients[0]
    expect((await first.get(list, { headers: { 'X-Player': actors[1] } })).status()).toBe(401)
    expect((await first.post(list + '/hide', { data: { game, revision: '0' } })).status()).toBe(400)
    expect(
      (await first.post(base + '/games/' + game + '/runs', { data: { snapshot: 'stale' } })).status(),
    ).toBe(404)
    expect((await read(first)).games).toHaveLength(0)
    await Promise.all(
      clients.map(async (c, i) => {
        const run = await start(c, game, snapshot)
        const save = await c.post(base + '/games/' + game + '/saves/auto', {
          data: { run, revision: 0, score: 50 + i, data: JSON.stringify({ personal: 'private-' + i }) },
        })
        expect(save.ok()).toBe(true)
      }),
    )
    const hide = (revision: string) => first.post(list + '/hide', { data: { game, revision } })
    const old = (await read(first)).games[0]
    const writeAt = performance.now()
    await Promise.all(
      Array.from({ length: 32 }, (_, i) => start(clients[i % clients.length], game, snapshot)),
    )
    const writeMs = Math.round(performance.now() - writeAt)
    expect((await hide(old.revision)).status()).toBe(409)
    const t = performance.now()
    const replies = await Promise.all(
      Array.from({ length: 32 }, (_, i) => clients[i % clients.length].get(list)),
    )
    const readMs = Math.round(performance.now() - t)
    for (const [i, r] of replies.entries()) {
      expect(r.status()).toBe(200)
      const row = await r.json()
      expect(isRecentPage(row)).toBe(true)
      expect(row.games).toHaveLength(1)
      expect(row.games[0].score).toBe(50 + (i % clients.length))
      expect(await r.text()).not.toContain('private-')
      expect(row.games[0].last_run).toBeUndefined()
    }
    console.log('P6 4 accounts, 32 starts ms', writeMs, '32 recent reads ms', readMs)
    const latest = (await read(first)).games[0]
    expect((await hide(latest.revision)).ok()).toBe(true)
    expect((await hide(latest.revision)).ok()).toBe(true)
    expect((await read(first)).games).toHaveLength(0)
    expect((await read(clients[1])).games).toHaveLength(1)
    await site.restart()
    expect((await read(first)).games).toHaveLength(0)
    await start(first, game, snapshot)
    expect((await read(first)).games[0].score).toBe(50)
  } finally {
    await Promise.all(clients.map((c) => c.dispose()))
  }
})

test('最近列表有上限，按开局排序，发新版、回滚和下架即时生效', async ({ request, site }) => {
  const root = admin + '/api/v1/admin'
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  await login(request, site.keyFile, 'recent-cap@example.test')
  type Version = { id: string; snapshot: string; revision: number }
  const live = new Map<string, Version>()
  const decide = async (row: Version, action: string) => {
    const result = await request.post(root + '/games/' + row.id + '/decision', {
      headers,
      data: { ...row, reviewed: true, action },
    })
    expect(result.status()).toBe(200)
    if (action === 'unpublish') live.delete(row.id)
    else live.set(row.id, { ...row, revision: row.revision + 1 })
  }
  const publish = async (id: string, n = 1) => {
    const sent = await request.post(root + '/uploads', {
      headers: { ...headers, 'Content-Type': 'application/zip' },
      data: await fixture(id, n),
    })
    expect(sent.ok()).toBe(true)
    await decide(await sent.json(), 'publish')
    return live.get(id)!
  }
  try {
    for (let i = 0; i <= recentLimit; i++) {
      const row = await publish('rec-' + i)
      await start(request, row.id, row.snapshot)
    }
    const initial = await read(request)
    expect(initial.games).toHaveLength(recentLimit)
    expect(initial.games[0].manifest.id).toBe('rec-' + recentLimit)
    expect(initial.games.at(-1)!.manifest.id).toBe('rec-1')
    const first = live.get('rec-0')!
    await start(request, first.id, first.snapshot)
    expect((await read(request)).games[0].manifest.id).toBe(first.id)
    const next = await publish(first.id, 2)
    expect((await read(request)).games[0].snapshot).toBe(next.snapshot)
    await decide({ ...first, revision: next.revision }, 'rollback')
    expect((await read(request)).games[0].snapshot).toBe(first.snapshot)
    await decide(live.get(first.id)!, 'unpublish')
    const after = await read(request)
    expect(after.games).toHaveLength(recentLimit)
    expect(after.games.some((g) => g.manifest.id === first.id)).toBe(false)
  } finally {
    for (const row of live.values()) await decide(row, 'unpublish')
  }
})
