import { readFile } from 'node:fs/promises'
import { zipSync, unzipSync } from 'fflate'
import { test, expect, player, cdn } from '../../Common/Tools/p1-test'
import { inspect, digest } from '../src/modules/publishing/archive'
import { readCommand, readGameEvent, type Catalog } from '../../Common/Contracts/src'

test('发布校验兼容旧包，保留图形声明，过滤异常桥消息', async () => {
  const zip = unzipSync(await readFile('Server/dist/samples/webgl.zip'))
  const game = JSON.parse(Buffer.from(zip['game.json']).toString())
  const pack = (renderers: unknown) =>
    Buffer.from(
      zipSync({
        ...zip,
        'game.json': Buffer.from(JSON.stringify({ ...game, renderers })),
        'road.wgsl': Buffer.from('// test shader'),
      }),
    )
  expect((await inspect(pack(undefined))).manifest.renderers).toBeUndefined()
  expect((await inspect(pack(game.renderers))).manifest.renderers).toEqual([
    'webgpu',
    'webgl2',
    'webgl',
    'canvas2d',
  ])
  for (const bad of [[], ['webgpu', 'webgpu'], ['vulkan'], 'auto'])
    await expect(inspect(pack(bad))).rejects.toThrow(/game.json/)
  const envelope = (body: unknown) => ({ session: 'a', version: 1, body })
  const run = { type: 'run', mode: 'demo', muted: true, fresh: false }
  expect(readCommand(envelope(run), 'a')).toMatchObject(run)
  expect(readCommand(envelope({ ...run, renderer: 'fake' }), 'a')).toBeUndefined()
  expect(readCommand(envelope({ ...run, visibleBottom: 1.2 }), 'a')).toBeUndefined()
  expect(
    readGameEvent(envelope({ type: 'renderer', active: 'webgpu', reason: 'unknown' }), 'a'),
  ).toBeUndefined()
})

test('并发拉取同一霓虹疾驰脚本只读一次，重验复用版本', async ({ request, site }) => {
  await site.restart()
  const index = (await (await request.get(player + '/catalog.json')).json()) as Catalog
  expect(index.graphics).toBe(1)
  const game = index.games.find((g) => g.manifest.id === 'webgl')!
  expect(game.manifest.renderers).toEqual(['webgpu', 'webgl2', 'webgl', 'canvas2d'])
  const base = cdn + '/games/webgl/' + game.snapshot + '/'
  const html = await (await request.get(base)).text()
  const url = new URL(/<script[^>]+src="([^"]+)"/.exec(html)![1], base).href
  const start = performance.now()
  const responses = await Promise.all(Array.from({ length: 32 }, () => request.get(url)))
  const elapsed = Math.round(performance.now() - start)
  const sources = responses.map((r) => r.headers()['x-flipplay-cache'])
  const counts = ['read', 'shared', 'hit'].map((k) => sources.filter((i) => i === k).length)
  const bytes = await responses[0].body()
  expect(bytes.toString()).toContain('@fragment')
  expect(bytes.toString()).toContain('#version 300 es')
  const hash = digest(bytes)
  for (const r of responses) {
    expect(r.status()).toBe(200)
    expect(digest(await r.body())).toBe(hash)
  }
  expect(counts[0]).toBe(1)
  expect(counts[1] + counts[2]).toBe(31)
  expect(
    (await request.get(url, { headers: { 'If-None-Match': responses[0].headers().etag } })).status(),
  ).toBe(304)
  console.log('P5 batch 32 GETs', bytes.length, 'bytes', elapsed, 'ms read/shared/hit', ...counts)
})
