import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { test, expect, player, admin, mailCode } from '../../Common/Tools/p1-test'
import { admission } from '../src/infrastructure/admission'
import type { Overview } from '@mini/contracts'

test('并发控制只拒绝超出预算的请求，释放后恢复', async () => {
  const app = new Hono()
  let unblock!: () => void, started!: () => void
  const gate = new Promise<void>((r) => {
    unblock = r
  })
  const active = new Promise<void>((r) => {
    started = r
  })
  app.get('/read', admission(1), async (c) => {
    started()
    await gate
    return c.text('ok')
  })
  app.get('/save', admission(1), (c) => c.text('ok'))
  const first = app.request('/read')
  await active
  const busy = await app.request('/read')
  expect(busy.status).toBe(503)
  expect(busy.headers.get('Retry-After')).toBe('1')
  expect((await app.request('/save')).status).toBe(200)
  unblock()
  expect((await first).status).toBe(200)
  expect((await app.request('/read')).status).toBe(200)
})
test('服务重启后验证码、会话和分页游标仍可用', async ({ request, site }) => {
  const base = player + '/api/v1/player'
  const { file, id } = await (
    await request.post(base + '/code', { data: { email: 'restart@example.test' } })
  ).json()
  const code = await mailCode(site.keyFile, file)
  await site.restart()
  const replies = await Promise.all(
    [1, 2].map(() => request.post(base + '/login', { data: { id, code } })),
  )
  expect(replies.map((r) => r.status()).sort()).toEqual([200, 401])
  const page = await (await request.get(base + '/feed?limit=1')).json()
  expect(page.cursor).toBeTruthy()
  await site.restart()
  expect((await (await request.get(base + '/me')).json()).player.email).toBe('restart@example.test')
  const more = await request.get(base + '/feed?cursor=' + page.cursor)
  expect(more.status()).toBe(200)
  expect((await more.json()).ids).not.toContain(page.ids[0])
})
test('同一游戏多账号写入，重复事件和同槽竞争保持一致', async ({ playwright, site, request }) => {
  const base = player + '/api/v1/player',
    game = base + '/games/canvas-2d'
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  const snapshot = (await (await request.get(player + '/catalog.json')).json()).games.find(
    (g: { manifest: { id: string } }) => g.manifest.id === 'canvas-2d',
  ).snapshot
  const metrics = async () =>
    (
      (await (
        await request.get(admin + '/api/v1/admin/operations/overview', { headers })
      ).json()) as Overview
    ).games.find((g) => g.id === 'canvas-2d')!
  const before = await metrics()
  const clients = await Promise.all(Array.from({ length: 12 }, () => playwright.request.newContext()))
  try {
    const runs = await Promise.all(
      clients.map(async (c, i) => {
        const { id, file } = await (
          await c.post(base + '/code', { data: { email: 'player' + i + '@example.test' } })
        ).json()
        expect(
          (
            await c.post(base + '/login', { data: { id, code: await mailCode(site.keyFile, file) } })
          ).status(),
        ).toBe(200)
        const session = await c.post(game + '/runs', { data: { snapshot } })
        expect(session.status()).toBe(200)
        return (await session.json()).id
      }),
    )
    const write = (i: number, revision: number) =>
      clients[i].post(game + '/saves/auto', {
        data: { run: runs[i], revision, score: i, data: JSON.stringify({ i }) },
      })
    const start = performance.now()
    const latencies: number[] = []
    await Promise.all(
      clients.map(async (c, i) => {
        const card = randomUUID()
        const t = performance.now()
        const [saved, like, view, duplicate] = await Promise.all([
          write(i, 0),
          c.post(game + '/reactions', { data: { kind: 'like', on: true } }),
          c.post(game + '/events', { data: { card, kind: 'exposure' } }),
          c.post(game + '/events', { data: { card, kind: 'exposure' } }),
        ])
        latencies.push(Math.round(performance.now() - t))
        expect([saved, like, view, duplicate].map((r) => r.status())).toEqual([200, 200, 200, 200])
      }),
    )
    console.log(
      '12 local clients, 48 requests, batch ms',
      Math.round(performance.now() - start),
      'max client ms',
      Math.max(...latencies),
    )
    const race = await Promise.all(Array.from({ length: 8 }, () => write(0, 1)))
    expect(race.filter((r) => r.status() === 200)).toHaveLength(1)
    expect(race.filter((r) => r.status() === 409)).toHaveLength(7)
    const after = await metrics()
    expect(after.likes - before.likes).toBe(12)
    expect(after.plays - before.plays).toBe(12)
    expect(after.views - before.views).toBe(12)
  } finally {
    await Promise.all(clients.map((c) => c.dispose()))
  }
})
