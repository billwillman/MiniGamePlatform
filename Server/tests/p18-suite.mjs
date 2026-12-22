import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cluster } from '../deploy/local.mjs'
import { testChannels } from './p12-channels.mjs'
import { testCommunity } from './p14-community.mjs'
import { verifyPlatform } from './p16-sdk.mjs'
import { chromium } from '@playwright/test'
const p27 = process.argv.includes('--p27')
const p19 = p27 || process.argv.includes('--p19')
const p20 = p19 || process.argv.includes('--p20')
const root = await mkdtemp(join(tmpdir(), p20 ? 'flipplay-p20-' : 'flipplay-p18-'))
const account = '/api/v1/player',
  ops = '/api/v1/admin/operations'
const nodes = new Set()
let app, browser
async function send(site, path, auth = {}, body, expected = 200) {
  const res = await fetch(site + path, {
    headers: {
      origin: site,
      ...auth,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    method: body === undefined ? 'GET' : 'POST',
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  nodes.add(res.headers.get('x-flipplay-instance'))
  const text = await res.text()
  if (!expected) return res.status
  assert.equal(res.status, expected, path + ' ' + text.slice(0, 135))
  return JSON.parse(text)
}
async function login(site, who) {
  const { id, file } = await send(site, account + '/code', {}, { email: who + '@example.test' })
  const code = await readFile(join(root, 'mail', file), 'utf8')
  const r = await fetch(site + account + '/login', {
    headers: { origin: site, 'content-type': 'application/json' },
    method: 'POST',
    body: JSON.stringify({ id, code }),
  })
  assert.equal(r.status, 200)
  const user = await r.json(),
    cookie = r.headers.get('set-cookie').split(';')[0]
  const profile = await send(site, account + '/me', { cookie }).then((r) => r.player)
  assert.equal(profile.id, user.player.id)
  return { cookie, id: profile.id }
}
try {
  app = await cluster({
    root,
    p19,
    p27,
    port: p27 ? 5720 : p19 ? 5540 : p20 ? 5510 : 5490,
    pgPort: p27 ? 15720 : p19 ? 15524 : p20 ? 15521 : 15519,
    next: true,
    p20,
  })
  const [player, admin, cdn, creator] = app.origins
  const key = (await readFile(join(root, 'operator.key'), 'utf8')).trim(),
    headers = { authorization: 'Bearer ' + key }
  const pending = ops + '/creators'
  await send(admin, pending, {}, undefined, 401)
  await send(creator, '/api/v1/creator/games', {}, undefined, 401)
  const author = async (name) => {
    const user = await login(player, name)
    const submitted = await send(
      player,
      account + '/creator/apply',
      { cookie: user.cookie },
      { reason: '测试作品申请' },
    )
    assert.equal(submitted.creator, 'pending')
    const row = (await send(admin, pending, headers)).items.find((v) => v.id === user.id)
    const path = pending + '/' + row.id
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        send(admin, path, headers, { status: 'active', revision: row.revision }, 0),
      ),
    )
    assert.equal(results.filter((r) => r === 200).length, 1)
    assert.equal(results.filter((r) => r === 409).length, 7)
    const auth = { cookie: (await login(creator, name)).cookie }
    await send(creator, '/api/v1/creator/games', auth)
    const rev = await send(admin, path, headers, { status: 'suspended', revision: row.revision + 1 })
    await send(creator, '/api/v1/creator/games', auth, undefined, 401)
    await send(admin, path, headers, { status: 'active', revision: rev.revision })
    return login(creator, name)
  }
  const owner = await author('alice'),
    other = await author('bob')
  const a = await login(player, 'carol'),
    b = await login(player, 'dave')
  const actor = { cookie: a.cookie, 'x-player': a.id }
  await send(player, account + '/profile', { ...actor, 'x-player': b.id }, undefined, 401)
  const profile = await send(player, account + '/profile', actor, {
    name: '星河玩家',
    bio: '喜欢音乐与街机',
    avatar: 'star',
  })
  assert.equal(profile.name, '星河玩家')
  await send(player, account + '/profile', actor, { name: 'X', bio: '', avatar: 'bad' }, 400)
  console.log('PASS P11 profile, roles, optimistic approvals, freeze and restore')
  const { id } = await testChannels({
    fixture: p27
      ? 'Server/dist-p27/samples/canvas-2d.zip'
      : p19
        ? 'Server/dist-p19/samples/canvas-2d.zip'
        : p20
          ? 'Server/dist-p20/samples/canvas-2d.zip'
          : undefined,
    player,
    admin,
    cdn,
    creator,
    headers,
    owner: owner.cookie,
    other: other.cookie,
  })
  console.log('PASS P12-13 upload, preview, owner, split versions, review and rollback')
  await testCommunity({ player, admin, key, a, b, game: 'canvas-2d' })
  console.log('PASS P14-15 discovery, follows, replies, reports and blocking')
  const { games } = await send(player, '/catalog.json')
  const sample = games.find((r) => r.manifest.id === 'canvas-2d')
  await verifyPlatform({ origin: player, actor: a.id, cookie: a.cookie, snapshot: sample.snapshot })
  console.log('PASS P16 boards, achievements and levels')
  const feed = account + '/feed',
    prefs = account + '/preferences'
  const rhythm = games.find((r) => r.manifest.id === 'rhythm')
  await send(player, prefs, actor, { genres: [rhythm.manifest.genre], enabled: true })
  const first = await send(player, feed + '?limit=1', actor)
  assert.equal(first.ids[0], 'rhythm')
  assert.ok(first.cursor)
  await send(player, feed + '?cursor=' + first.cursor, { cookie: b.cookie }, undefined, 409)
  await send(player, prefs + '/mute', actor, { game: 'webgl', on: true })
  assert.ok(!(await send(player, feed + '?cursor=' + first.cursor, actor)).ids.includes('webgl'))
  await send(player, account + '/social/players/' + owner.id + '/block', actor, { on: true })
  const ranking = await send(player, feed + '?head=1', actor)
  assert.ok(!ranking.ids.includes(id))
  assert.ok((await send(player, feed + '?head=1', { cookie: b.cookie })).ids.includes(id))
  await send(player, account + '/social/players/' + owner.id + '/block', actor, { on: false })
  await send(player, prefs, actor, { genres: ['无效分类'], enabled: true }, 409)
  await send(player, prefs, { cookie: b.cookie }, { genres: [], enabled: false })
  const times = [],
    started = performance.now()
  for (let round = 0; round < 10; round++)
    await Promise.all(
      Array.from({ length: 16 }, async (_, i) => {
        const begin = performance.now()
        const value = await send(player, feed + '?head=1&limit=24', i % 2 ? actor : { cookie: b.cookie })
        if (i % 2) assert.ok(!value.ids.includes('webgl'))
        else assert.ok(value.ids.includes('webgl'))
        times.push(performance.now() - begin)
      }),
    )
  times.sort((a, b) => a - b)
  assert.ok(nodes.has('node-1') && nodes.has('node-2'))
  const elapsed = performance.now() - started
  console.log(
    'PASS P18 local feed two workers, 16 concurrent, 160 reads, 0 failures',
    JSON.stringify({
      ms: Math.round(elapsed),
      p95: Math.round(times[151]),
      p99: Math.round(times[158]),
    }),
  )
  const metrics = await send(admin, ops + '/analysis', headers)
  assert.ok(metrics.games.every((g) => g.quality >= 0 && g.quality <= 100))
  assert.ok(metrics.games.some((g) => g.id === 'canvas-2d'))
  browser = await chromium.launch()
  const { verifyViews } = await import('./p18-views.mjs')
  await verifyViews({ browser, player, creator, admin, id, owner, a, key, p20, p19 })
  const { verifyPlatformBrowser } = await import('./p16-browser.mjs')
  await verifyPlatformBrowser({ browser, origin: player, cookie: a.cookie })
  console.log('PASS P16 simulated gamepad, SDK panel and engine adapter')
  if (p20) {
    const { verifyWishes } = await import('./p20-wishes.mjs')
    await verifyWishes({ app, browser, player, admin, creator, a, b, key, send, p19 })
  }
  if (p27) {
    const { verifyStudio } = await import('./p27-studio.mjs')
    await verifyStudio({ app, root, send, browser, owner, other, a, b, headers, id })
  }
  const { measureFeed } = await import('./p18-capacity.mjs')
  await measureFeed(app, player, actor)
  console.log('PASS P11–P18 integration')
} finally {
  await browser?.close()
  await app?.stop()
  if (app) await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 350 })
}
