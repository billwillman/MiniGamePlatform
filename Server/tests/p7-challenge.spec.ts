import { isCareer } from '../../Common/Contracts/src'
import { drizzle } from 'drizzle-orm/pglite'
import { playerRoutes } from '../src/entries/player'
import { LocalMail } from '../src/infrastructure/local-mail'
import { Problem } from '../src/modules/publishing/problem'
import { PGlite } from '@electric-sql/pglite'
import { pruneChallenges } from '../src/infrastructure/expiry'
import { readFile } from 'node:fs/promises'
import { unzipSync, zipSync } from 'fflate'
import { test, expect, player, admin, fixture, mailCode } from '../../Common/Tools/p1-test'
import { isManifest, leaderboardSize, type ChallengeBoard } from '../../Common/Contracts/src'

const api = player + '/api/v1/player'
const id = 'test-challenge'
const path = api + '/leaderboards/' + id

test('发布清单按需启用挑战，时长与上限必须是范围内的整数', async () => {
  const raw = JSON.parse(Buffer.from(unzipSync(await fixture(id))['game.json']).toString())
  expect(isManifest({ ...raw, challenge: undefined })).toBe(true)
  for (const challenge of [
    null,
    {},
    { durationMs: 4999, maxScore: 1 },
    { durationMs: 180001, maxScore: 1 },
    { durationMs: 5000, maxScore: 1.5 },
    { durationMs: 5000, maxScore: 0 },
  ]) {
    expect(isManifest({ ...raw, challenge })).toBe(false)
  }
})

test('多账号同时结算与热榜合并，重复提交、个人最佳与版本变更相互隔离', async ({
  site,
  playwright,
  request,
}) => {
  test.setTimeout(85000)
  const management = admin + '/api/v1/admin'
  const headers = { Authorization: 'Bearer ' + (await readFile(site.keyFile, 'utf8')) }
  let revision = 0,
    live = ''
  async function decide(snapshot: string, action: string) {
    const r = await request.post(management + '/games/' + id + '/decision', {
      headers,
      data: { action, snapshot, revision, reviewed: true },
    })
    expect(r.status()).toBe(200)
    revision++
    live = action === 'unpublish' ? '' : snapshot
  }
  async function publish(n: number) {
    const files = unzipSync(await fixture(id, n))
    const manifest = JSON.parse(Buffer.from(files['game.json']).toString())
    files['game.json'] = Buffer.from(
      JSON.stringify({ ...manifest, challenge: { durationMs: 5000, maxScore: 21 } }),
    )
    const upload = await request.post(management + '/uploads', {
      headers: { ...headers, 'Content-Type': 'application/zip' },
      data: Buffer.from(zipSync(files)),
    })
    expect(upload.ok()).toBe(true)
    const version = await upload.json()
    revision = version.revision
    await decide(version.snapshot, 'publish')
    return version.snapshot as string
  }
  const clients = await Promise.all(
    Array.from({ length: leaderboardSize + 1 }, () => playwright.request.newContext()),
  )
  try {
    const snapshot = await publish(1)
    const url = path + '?snapshot=' + snapshot
    expect((await request.post(path + '/start', { data: { snapshot } })).status()).toBe(401)
    const identities: string[] = []
    // Keep both batches within the local OTP quota. Sessions must survive the service restart.
    for (const [start, end] of [
      [0, 11],
      [11, 21],
    ]) {
      await site.restart()
      identities.push(
        ...(await Promise.all(
          clients.slice(start, end).map(async (c, i) => {
            const code = await (
              await c.post(api + '/code', {
                data: { email: 'p7-rank-' + (i + start) + '@example.test' },
              })
            ).json()
            const login = await c.post(api + '/login', {
              data: { id: code.id, code: await mailCode(site.keyFile, code.file) },
            })
            expect(login.ok()).toBe(true)
            return (await login.json()).player.id
          }),
        )),
      )
    }
    const start = (i: number) => clients[i].post(path + '/start', { data: { snapshot } })
    const finish = (i: number, attempt: string, score: number) =>
      clients[i].post(path + '/finish', { data: { snapshot, attempt, score } })
    const first = await Promise.all([start(0), start(0)])
    expect(first.map((r) => r.status()).sort()).toEqual([200, 429])
    const runs = [
      (await first.find((r) => r.ok())!.json()).attempt,
      ...(await Promise.all(
        clients.slice(1).map(async (_, i) => {
          const response = await start(i + 1)
          expect(response.status()).toBe(200)
          return (await response.json()).attempt
        }),
      )),
    ]
    expect((await finish(0, runs[0], 1)).status()).toBe(409)
    expect((await finish(1, runs[0], 1)).status()).toBe(404)
    expect((await finish(0, runs[0], 22)).status()).toBe(400)
    expect((await finish(0, runs[0], 1.25)).status()).toBe(400)
    expect((await clients[0].get(url, { headers: { 'X-Player': identities[1] } })).status()).toBe(401)
    await new Promise((resolve) => setTimeout(resolve, 1050))
    const second = (await (await start(20)).json()).attempt
    await new Promise((resolve) => setTimeout(resolve, 5100))
    expect((await (await request.get(url)).json()).entries).toHaveLength(0)
    const writeTime = performance.now()
    const submissions = await Promise.all(
      Array.from({ length: 32 }, (_, i) => finish(i % 21, runs[i % 21], i % 21)),
    )
    const writeMs = Math.round(performance.now() - writeTime)
    expect(submissions.map((r) => r.status())).toEqual(Array(32).fill(200))
    expect((await finish(20, runs[20], 19)).status()).toBe(409)
    expect((await finish(20, second, 3)).status()).toBe(200)
    const readTime = performance.now()
    const replies = await Promise.all(Array.from({ length: 32 }, (_, i) => clients[i % 21].get(url)))
    const readMs = Math.round(performance.now() - readTime)
    const sources = replies.map((r) => r.headers()['x-flipplay-board'])
    console.log(
      'P7 concurrent burst, 21 accounts, 32 finishes ms',
      writeMs,
      '32 reads ms',
      readMs,
      'read/shared/hit',
      ...['read', 'shared', 'hit'].map((s) => sources.filter((v) => v === s).length),
    )
    expect(sources.filter((s) => s === 'read')).toHaveLength(1)
    for (const [i, response] of replies.entries()) {
      expect(response.status()).toBe(200)
      expect(response.headers()['cache-control']).toContain('no-store')
      const board: ChallengeBoard = await response.json()
      expect(board.entries.map((row) => row.score)).toEqual(Array.from({ length: 20 }, (_, n) => 20 - n))
      expect(board.best).toBe(i % 21)
      expect(board.entries.filter((row) => row.mine).map((row) => row.score)).toEqual(
        i % 21 ? [i % 21] : [],
      )
      expect(await response.text()).not.toContain(identities[i % 21])
      expect(await response.text()).not.toContain('@example.test')
    }
    if (test.info().project.name === 'p8') {
      const profile = api + '/career'
      expect((await request.get(profile)).status()).toBe(401)
      expect((await clients[0].get(profile, { headers: { 'X-Player': identities[1] } })).status()).toBe(
        401,
      )
      const began = performance.now()
      const history = await Promise.all(
        Array.from({ length: 24 }, (_, i) => clients[i % 21].get(profile)),
      )
      console.log('P8 21 accounts, 24 career reads ms', Math.round(performance.now() - began))
      for (const [i, r] of history.entries()) {
        const index = i % 21,
          body = await r.json()
        expect(r.status()).toBe(200)
        expect(r.headers()['cache-control']).toContain('no-store')
        expect(isCareer(body)).toBe(true)
        expect(body.totals).toEqual({
          rounds: index === 20 ? 2 : 1,
          games: 1,
          halves: Number(index >= 11),
          perfects: 0,
        })
        expect(body.records[0]).toMatchObject({
          best: index,
          latest: index === 20 ? 3 : index,
          current: true,
        })
        expect(await r.text()).not.toContain('@example.test')
        expect(await r.text()).not.toContain(identities[index])
        expect((await submissions[i].json()).unlocked).toEqual(
          index >= 11 ? ['first', 'half'] : ['first'],
        )
      }
    }
    const guest: ChallengeBoard = await (await request.get(url)).json()
    expect(guest.best).toBeNull()
    expect(guest.entries.some((row) => row.mine)).toBe(false)
    const burst = await Promise.all(Array.from({ length: 120 }, (_, i) => clients[i % 21].get(url)))
    for (const response of burst) {
      expect([200, 503]).toContain(response.status())
      if (response.status() === 503) expect(response.headers()['retry-after']).toBe('1')
    }
    console.log(
      'P7 120 burst reads, retryable busy responses',
      burst.filter((r) => r.status() === 503).length,
    )
    expect((await request.get(url)).status()).toBe(200)
    const next = await publish(2)
    expect((await request.get(url)).status()).toBe(409)
    expect((await finish(0, runs[0], 0)).status()).toBe(409)
    expect((await (await request.get(path + '?snapshot=' + next)).json()).entries).toEqual([])
    if (test.info().project.name === 'p8')
      expect((await (await clients[0].get(api + '/career')).json()).records[0].current).toBe(false)
    await decide(snapshot, 'rollback')
    await site.restart()
    expect((await (await clients[20].get(url)).json()).best).toBe(20)
    if (test.info().project.name === 'p8')
      expect((await (await clients[20].get(api + '/career')).json()).records[0]).toMatchObject({
        current: true,
        best: 20,
        latest: 3,
        rounds: 2,
      })
    await decide(snapshot, 'unpublish')
    if (test.info().project.name === 'p8')
      expect((await (await clients[0].get(api + '/career')).json()).records[0].title).toBe('已下架游戏')
    expect((await request.get(url)).status()).toBe(409)
  } finally {
    await Promise.all(clients.map((c) => c.dispose()))
    if (live) await decide(live, 'unpublish')
  }
})

test('集中到期分批清理，未过期挑战和历史最佳保留', async () => {
  const db = new PGlite()
  try {
    for (const sql of ['0001-publishing', '0002-player', '0006-challenge']) {
      await db.exec(await readFile('Server/db/migrations/' + sql + '.sql', 'utf8'))
    }
    await db.exec(`INSERT INTO players(id,email,name) VALUES('one','one@example.test','One');
 INSERT INTO games(id) VALUES('race');
 INSERT INTO versions(snapshot,game,number,manifest,files,bytes,created)
 VALUES('v1','race',1,'{}','{}',0,'today');
 INSERT INTO game_bests(snapshot,owner,score) VALUES('v1','one',5);
 INSERT INTO challenge_attempts(id,owner,snapshot,expires)
 SELECT i::text,'one','v1',now()-interval '1 minute' FROM generate_series(1,501) i;
 INSERT INTO challenge_attempts(id,owner,snapshot) VALUES('active','one','v1');`)
    expect(await pruneChallenges(db)).toBe(true)
    expect((await db.query('SELECT count(*)::int AS n FROM challenge_attempts')).rows).toEqual([
      { n: 2 },
    ])
    expect(await pruneChallenges(db)).toBe(false)
    expect((await db.query('SELECT id FROM challenge_attempts')).rows).toEqual([{ id: 'active' }])
    expect((await db.query('SELECT score FROM game_bests')).rows).toEqual([{ score: 5 }])
  } finally {
    await db.close()
  }
})

test('榜单接口占满读预算时独立处理写入和身份请求，压力解除后恢复', async () => {
  const db = new PGlite()
  try {
    for (const script of ['0001-publishing', '0002-player', '0006-challenge'])
      await db.exec(await readFile('Server/db/migrations/' + script + '.sql', 'utf8'))
    const snapshot = 'a'.repeat(64)
    await db.exec(`INSERT INTO games(id,live) VALUES('race','${snapshot}');
 INSERT INTO versions(snapshot,game,number,manifest,files,bytes,created,approved)
 VALUES('${snapshot}','race',1,'{"challenge":{"durationMs":5000,"maxScore":8}}','{}',0,'today',true);`)
    const routes = playerRoutes(drizzle(db), new LocalMail('unused'), player, true, true).api
    routes.onError((error, c) =>
      c.json({ error: error.message }, error instanceof Problem ? error.status : 500),
    )
    const read = () => routes.request('/leaderboards/race?snapshot=' + snapshot)
    // Dispatch in one turn so the 49th call reaches the gate before the database can respond.
    const first = Array.from({ length: 48 }, read)
    const refused = read()
    const identity = routes.request('/me')
    const write = routes.request('/leaderboards/race/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ snapshot }),
    })
    const all = await Promise.all(first)
    expect((await refused).status).toBe(503)
    expect((await refused).headers.get('retry-after')).toBe('1')
    expect((await write).status).toBe(401)
    expect((await identity).status).toBe(200)
    expect(all.every((r) => r.status === 200)).toBe(true)
    expect(all.filter((r) => r.headers.get('x-flipplay-board') === 'read')).toHaveLength(1)
    expect((await read()).status).toBe(200)
  } finally {
    await db.close()
  }
})
