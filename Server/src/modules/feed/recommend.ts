import { personalized, permitted } from './quality'
import { randomUUID } from 'node:crypto'
import type { Database } from '../../infrastructure/database'
import { sql } from 'drizzle-orm'
import type { FeedPage } from '@mini/contracts'
import { Problem } from '../publishing/problem'
export class Recommendations {
  constructor(
    private db: Database,
    private advanced = false,
  ) {}
  private heads = new Map<string, Promise<FeedPage>>()
  // A player requesting just the initial ranking will never consume a feed cursor.
  head(owner: string, limit: number) {
    if (owner && import.meta.env.VITE_P50 !== '1') return this.page(owner, undefined, limit, true)
    // Share only concurrent head reads for the exact same authenticated account.
    // Drop the promise on settlement, including errors. No player payload is cached.
    const key = owner + ':' + limit
    const existing = this.heads.get(key)
    if (existing) return existing
    const task = this.page(owner, undefined, limit, true).finally(() => this.heads.delete(key))
    this.heads.set(key, task)
    return task
  }
  async page(owner: string, cursor: string | undefined, limit: number, head = false): Promise<FeedPage> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 50)
      throw new Problem('每页可取 1 至 50 款游戏', 400)
    let ids: string[]
    let reasons: Record<string, string> | undefined
    if (cursor) {
      const window = await this.db.execute<{ ids: string[] }>(sql`
      SELECT ids FROM feed_pages WHERE id=${cursor} AND owner=${owner} AND expires>now()`)
      if (!window.rows.length) throw new Problem('列表已过期，请重新加载', 409)
      const live = await this.db.execute<{ id: string }>(sql`
      SELECT g.id FROM jsonb_array_elements_text(${JSON.stringify(window.rows[0].ids)}::jsonb) WITH ORDINALITY x(id,n)
      JOIN games g ON g.id=x.id WHERE g.live IS NOT NULL ${this.advanced ? sql`AND ${permitted(owner)}` : sql``} ORDER BY x.n`)
      ids = live.rows.map((g) => g.id)
    } else if (this.advanced) {
      const rows = await personalized(this.db, owner, head ? limit : 200)
      ids = rows.map((r) => r.id)
      reasons = Object.fromEntries(rows.slice(0, limit).map((r) => [r.id, r.reason]))
    } else {
      const result = await this.db.execute<{ id: string }>(sql`
 WITH recent AS (SELECT game,sum(plays) AS heat FROM daily_plays
 WHERE day>=(now() at time zone 'UTC')::date-6 GROUP BY game)
 SELECT g.id FROM games g JOIN versions v ON v.snapshot=g.live
 LEFT JOIN pins p ON p.game=g.id LEFT JOIN recent r ON r.game=g.id
 WHERE v.manifest->>'version'='1'
 ORDER BY (p.game IS NOT NULL) DESC, EXISTS(SELECT 1 FROM runs WHERE owner=${owner} AND game=g.id AND started>now()-interval '24 hours'),
 CASE WHEN EXISTS(SELECT 1 FROM recent) AND v.created::timestamptz>now()-interval '7 days'
 THEN (g.position+(extract(epoch from now())::bigint/86400))%3=0 ELSE false END DESC,
 coalesce(r.heat,0) DESC,g.position LIMIT ${head ? limit : 200}`)
      ids = result.rows.map((r) => r.id)
    }
    const next = ids.length > limit ? randomUUID() : null
    if (next) {
      await this.db.execute(
        sql`INSERT INTO feed_pages VALUES(${next},${owner},${JSON.stringify(ids.slice(limit))}::jsonb,now()+interval '5 minutes')`,
      )
    }
    return { ids: ids.slice(0, limit), cursor: next, reasons }
  }
}
