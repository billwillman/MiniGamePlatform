import { readFile } from 'node:fs/promises'
import { test, expect, mailCode, admin, player } from '../../Common/Tools/p1-test'
import type { APIRequestContext } from '@playwright/test'
import type { Overview, Catalog } from '@mini/contracts'
const base = player + '/api/v1/player'
const operations = admin + '/api/v1/admin/operations/overview'
async function signIn(client: APIRequestContext, email: string, key: string) {
  const challenge = await (await client.post(base + '/code', { data: { email } })).json()
  const code = await mailCode(key, challenge.file)
  const credentials = { id: challenge.id, code }
  const response = await client.post(base + '/login', { data: credentials })
  expect(response.status()).toBe(200)
  expect((await client.post(base + '/login', { data: credentials })).status()).toBe(401)
  return (await response.json()).player.id
}

test('账号与槽位隔离，首写竞争、重复互动和运营授权', async ({ request, browser, site }) => {
  const second = await browser.newContext()
  const other = second.request
  const catalog: Catalog = await (await request.get(player + '/catalog.json')).json()
  const g = base + '/games/webgl',
    slot = g + '/saves/auto'
  const snapshot = catalog.games.find((r) => r.manifest.id === 'webgl')!.snapshot
  expect((await request.get(slot)).status()).toBe(401)
  expect((await request.get(operations)).status()).toBe(401)
  const id = await signIn(request, 'alice@example.test', site.keyFile)
  await signIn(other, 'bob@example.test', site.keyFile)
  const start = async () => (await (await request.post(g + '/runs', { data: { snapshot } })).json()).id
  const run = await start()
  const write = { run, data: '{"race":[2,0,0,0,1]}', score: 0, revision: 0 }
  const results = await Promise.all([
    request.post(slot, { data: write }),
    request.post(slot, { data: write }),
  ])
  expect(results.map((r) => r.status()).sort()).toEqual([200, 409])
  expect((await other.post(slot, { data: write })).status()).toBe(409)
  expect((await other.get(slot, { headers: { 'x-player': id } })).status()).toBe(401)
  expect((await (await other.get(slot)).json()).revision).toBe(0)
  expect((await (await request.get(g + '/saves/manual')).json()).revision).toBe(0)
  expect((await request.post(base + '/games/rhythm/saves/auto', { data: write })).status()).toBe(409)
  expect(
    (
      await request.post(slot, {
        data: { ...write, revision: 1, data: JSON.stringify({ text: 'a'.repeat(17000) }) },
      })
    ).status(),
  ).toBe(400)
  for (const kind of ['like', 'favorite']) {
    for (let i = 0; i < 2; i++)
      expect((await request.post(g + '/reactions', { data: { kind, on: true } })).status()).toBe(200)
  }
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  const stats: Overview = await (await request.get(operations, { headers })).json()
  const webgl = stats.games.find((r) => r.id === 'webgl')!
  expect(webgl.likes).toBe(1)
  expect(webgl.favorites).toBe(1)
  const first = await (await request.get(base + '/feed?limit=1')).json()
  expect(first.ids).toHaveLength(1)
  expect(first.cursor).toBeTruthy()
  const page = base + '/feed?cursor=' + first.cursor
  expect((await other.get(page)).status()).toBe(409)
  const next = await (await request.get(page)).json()
  expect(next.ids).not.toContain(first.ids[0])
  expect(next.ids).toHaveLength(catalog.games.length - 1)
  await second.close()
})
test('演示与预览隔离，节拍样例完成一局，运营读数只计一次', async ({ page, request, site }) => {
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  async function stats() {
    const result: Overview = await (await request.get(operations, { headers })).json()
    return result.games.find((g) => g.id === 'rhythm')!
  }
  const before = await stats()
  await page.goto(admin)
  await page.locator('.game').filter({ hasText: '节拍脉冲' }).click()
  await page.locator('.preview').click()
  await page.getByText('接管游玩').click()
  await page.waitForTimeout(1150)
  await page.getByText('退出预览').click()
  expect(await stats()).toEqual(before)
  await page.goto(player + '/?game=rhythm')
  await expect(page.locator('#stage')).toHaveAttribute('data-state', 'demo')
  await expect.poll(async () => (await stats()).views).toBe(before.views + 1)
  expect((await stats()).plays).toBe(before.plays)
  await page.locator('#play').click()
  await expect(page.locator('#stage')).toHaveAttribute('data-state', 'play')
  await expect
    .poll(async () => (await stats()).finishes, { timeout: 28500, intervals: [1000] })
    .toBe(before.finishes + 1)
  const after = await stats()
  expect(after.plays).toBe(before.plays + 1)
  expect(after.millis - before.millis).toBeGreaterThan(17000)
  await expect(page.locator('#stage')).toHaveAttribute('data-state', 'demo')
})
