import { type Careers, recordResult } from './career'
import type { Milestone, Settlement } from '@mini/contracts'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import {
  isId,
  leaderboardSize,
  type ChallengeRules,
  type ChallengeBoard,
  type ChallengeAttempt,
} from '@mini/contracts'
import { Problem } from '../publishing/problem'

type Ranked = { owner: string; name: string; score: number }
type Cached = { expires: number; rows: Promise<Ranked[]>; ready: boolean }
function version(game: string, snapshot: unknown) {
  if (!isId(game) || typeof snapshot !== 'string' || !/^[a-f0-9]{64}$/.test(snapshot))
    throw new Problem('无效的游戏版本', 400)
  return snapshot
}
async function live(db: Pick<Database, 'execute'>, game: string, snapshot: string, lock = false) {
  const result = await db.execute<{
    rules: ChallengeRules | null
  }>(sql`SELECT v.manifest->'challenge' AS rules
 FROM games g JOIN versions v ON v.snapshot=g.live AND v.game=g.id
 WHERE g.id=${game} AND g.live=${snapshot} AND v.approved ${lock ? sql`FOR SHARE OF g` : sql.empty()}`)
  if (!result.rows.length) throw new Problem('游戏版本已更新或已下架，请刷新页面', 409)
  const rules = result.rows[0].rules
  if (!rules) throw new Problem('此版本未开启挑战', 404)
  return rules
}

export class Challenges {
  private cache = new Map<string, Cached>()
  constructor(
    private db: Database,
    private careers?: Careers,
    private shared = false,
  ) {}
  private top(snapshot: string) {
    const hit = this.cache.get(snapshot)
    if (hit && hit.expires > performance.now())
      return { source: hit.ready ? 'hit' : 'shared', rows: hit.rows }
    if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value!)
    // Cache the query itself, never an account-specific response. Evicted work cannot refill the map.
    const rows = this.db
      .execute<Ranked>(
        sql`SELECT b.owner,b.score,p.name FROM (
 SELECT owner,score,achieved FROM game_bests WHERE snapshot=${snapshot}
 ORDER BY score DESC,achieved,owner LIMIT ${leaderboardSize}
 ) b JOIN players p ON p.id=b.owner ORDER BY b.score DESC,b.achieved,b.owner`,
      )
      .then((r) => r.rows)
    const item: Cached = { rows, expires: performance.now() + 3000, ready: false }
    this.cache.set(snapshot, item)
    rows.then(
      () => {
        item.ready = true
        // Other instances may have committed a score. Only coalesce overlapping queries.
        if (this.shared && this.cache.get(snapshot) === item) this.cache.delete(snapshot)
      },
      () => {
        if (this.cache.get(snapshot) === item) this.cache.delete(snapshot)
      },
    )
    return { source: 'read', rows }
  }
  async read(game: string, raw: unknown, owner: string) {
    const snapshot = version(game, raw)
    await live(this.db, game, snapshot)
    const { rows, source } =
      import.meta.env.VITE_P50 === '1'
        ? {
            source: 'read',
            rows: this.db
              .execute<Ranked>(
                sql`SELECT b.owner,b.score,p.name FROM game_bests b
      JOIN players p ON p.id=b.owner WHERE b.snapshot=${snapshot} AND fp_board_allowed(${owner},b.owner)
      ORDER BY b.score DESC,b.achieved,b.owner LIMIT ${leaderboardSize}`,
              )
              .then((r) => r.rows),
          }
        : this.top(snapshot)
    const entries = (await rows).map((r) => ({ name: r.name, score: r.score, mine: r.owner === owner }))
    let best = entries.find((e) => e.mine)?.score ?? null
    if (owner && best === null) {
      const own = await this.db.execute<{ score: number }>(
        sql`SELECT score FROM game_bests WHERE snapshot=${snapshot} AND owner=${owner}`,
      )
      best = own.rows[0]?.score ?? null
    }
    return { source, board: { version: 1, entries, best } satisfies ChallengeBoard }
  }
  async start(game: string, raw: unknown, owner: string): Promise<ChallengeAttempt> {
    const snapshot = version(game, raw)
    return this.db.transaction(async (tx) => {
      await live(tx, game, snapshot, true)
      await tx.execute(sql`SELECT id FROM players WHERE id=${owner} FOR UPDATE`)
      const burst = await tx.execute(sql`SELECT 1 FROM challenge_attempts WHERE owner=${owner}
 AND started>statement_timestamp()-interval '1 second' LIMIT 1`)
      if (burst.rows.length) throw new Problem('挑战开始过于频繁，请稍后再试', 429)
      const attempt = randomUUID()
      await tx.execute(
        sql`INSERT INTO challenge_attempts(id,owner,snapshot) VALUES(${attempt},${owner},${snapshot})`,
      )
      return { attempt }
    })
  }
  async finish(
    game: string,
    raw: unknown,
    owner: string,
    attempt: unknown,
    score: unknown,
  ): Promise<Settlement> {
    const snapshot = version(game, raw)
    if (
      typeof attempt !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(attempt) ||
      typeof score !== 'number' ||
      !Number.isInteger(score) ||
      score < 0
    )
      throw new Problem('无效的挑战成绩', 400)
    const { improved, unlocked, changed } = await this.db.transaction(async (tx) => {
      const rules = await live(tx, game, snapshot, true)
      if (score > rules.maxScore) throw new Problem('成绩超出本关上限', 400)
      const locked = await tx.execute<{
        score: number | null
        elapsed: number
        unlocked?: Milestone[]
      }>(sql`SELECT score,${this.careers ? sql`unlocked,` : sql.empty()}
 extract(epoch FROM (clock_timestamp()-started))::float8 * 1000 AS elapsed
 FROM challenge_attempts WHERE id=${attempt} AND owner=${owner} AND snapshot=${snapshot}
 AND expires>clock_timestamp() FOR UPDATE`)
      const row = locked.rows[0]
      if (!row) throw new Problem('挑战不存在或已过期', 404)
      if (row.score !== null) {
        if (row.score !== score) throw new Problem('本局已经结算', 409)
        return { improved: false, unlocked: row.unlocked, changed: false }
      }
      if (row.elapsed + 100 < rules.durationMs) throw new Problem('挑战尚未结束', 409)
      const unlocked = this.careers
        ? await recordResult(tx, owner, game, snapshot, score, rules.maxScore)
        : undefined
      const awards = unlocked ? sql`, unlocked=${JSON.stringify(unlocked)}::jsonb` : sql.empty()
      await tx.execute(sql`UPDATE challenge_attempts SET score=${score} ${awards} WHERE id=${attempt}`)
      const best =
        await tx.execute(sql`INSERT INTO game_bests(snapshot,owner,score) VALUES(${snapshot},${owner},${score})
 ON CONFLICT(snapshot,owner) DO UPDATE SET score=excluded.score, achieved=excluded.achieved
 WHERE game_bests.score<excluded.score RETURNING score`)
      return { improved: best.rows.length > 0, unlocked, changed: true }
    })
    if (improved) this.cache.delete(snapshot)
    if (changed) this.careers?.invalidate(owner)
    return { ok: true, ...(unlocked ? { unlocked } : {}) }
  }
}
