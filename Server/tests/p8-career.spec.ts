import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { test, expect, player } from '../../Common/Tools/p1-test'
import { isCareer, careerLimit } from '../../Common/Contracts/src'
import { Careers } from '../src/modules/leaderboard/career'
import { Challenges } from '../src/modules/leaderboard/challenge'
import { playerRoutes } from '../src/entries/player'
import { LocalMail } from '../src/infrastructure/local-mail'
import { Problem } from '../src/modules/publishing/problem'
import { pruneChallenges } from '../src/infrastructure/expiry'

test('同账号多局并发、重提、版本和过期清理都保持成就计数，战绩查询有上限', async () => {
  const db = new PGlite()
  try {
    for (const name of ['0001-publishing', '0002-player', '0006-challenge', '0007-career'])
      await db.exec(await readFile('Server/db/migrations/' + name + '.sql', 'utf8'))
    const store = drizzle(db)
    const career = new Careers(store),
      boards = new Challenges(store, career)
    await db.exec("INSERT INTO players(id,email,name) VALUES ('me','tester@example.test','tester')")
    const snapshots = Array.from({ length: careerLimit + 1 }, (_, i) =>
      (i + 1).toString(16).padStart(64, '0'),
    )
    for (const [i, snapshot] of snapshots.entries()) {
      const id = 'game-' + i
      await db.query('INSERT INTO games(id,live) VALUES($1,$2)', [id, snapshot])
      await db.query(
        "INSERT INTO versions(snapshot,game,number,manifest,files,bytes,created,approved) VALUES($1,$2,1,$3,'{}',0,'today',true)",
        [snapshot, id, JSON.stringify({ title: id, challenge: { durationMs: 5000, maxScore: 9 } })],
      )
    }
    const seed = async (index: number) => {
      const attempt = randomUUID(),
        snapshot = snapshots[index]
      await db.query(
        "INSERT INTO challenge_attempts(id,owner,snapshot,started) VALUES($1,'me',$2,now()-interval '10 seconds')",
        [attempt, snapshot],
      )
      return (score: number) => boards.finish('game-' + index, snapshot, 'me', attempt, score)
    }
    const a = career.read('me')
    expect(career.read('me')).toBe(a)
    expect((await a).totals.rounds).toBe(0)
    const first = await seed(0)
    const replies = await Promise.all(Array.from({ length: 16 }, () => first(4)))
    expect(replies.every((r) => JSON.stringify(r.unlocked) === '["first"]')).toBe(true)
    const other = await Promise.all(Array.from({ length: 99 }, (_, i) => seed(i % 3)))
    const unlocks = []
    for (let i = 0; i < other.length; i += 15) {
      const batch = await Promise.all(other.slice(i, i + 15).map((fn) => fn(9)))
      unlocks.push(...batch.flatMap((r) => r.unlocked!))
    }
    expect(unlocks.sort()).toEqual(['half', 'hundred', 'perfect', 'ten', 'variety'])
    expect((await career.read('me')).totals).toEqual({ rounds: 100, games: 3, perfects: 99, halves: 99 })
    for (let i = 3; i < snapshots.length; i++) await (await seed(i))(2)
    await db.exec("UPDATE challenge_attempts SET expires=now()-interval '1 minute'")
    await pruneChallenges(db)
    const after = await career.read('me')
    expect(isCareer(after)).toBe(true)
    expect(after.records).toHaveLength(careerLimit)
    expect(after.totals.games).toBe(snapshots.length)
    expect(after.records[0].title).toBe('game-' + careerLimit)
    expect(after.totals.rounds).toBe(110)
    const routes = playerRoutes(store, new LocalMail('unused'), player, true, true, true).api
    routes.onError((error, c) =>
      c.json({ error: error.message }, error instanceof Problem ? error.status : 500),
    )
    const burst = Array.from({ length: 25 }, () => routes.request('/career'))
    const me = routes.request('/me')
    const results = await Promise.all(burst)
    expect(results.filter((r) => r.status === 401)).toHaveLength(24)
    expect(results[24].status).toBe(503)
    expect(results[24].headers.get('retry-after')).toBe('1')
    expect((await me).status).toBe(200)
    expect((await routes.request('/career')).status).toBe(401)
  } finally {
    await db.close()
  }
})
