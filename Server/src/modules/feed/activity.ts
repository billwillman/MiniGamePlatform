import { randomUUID } from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import { runs, impressions, pins, players } from '../../../db/schema/player'
import { games } from '../../../db/schema/publishing'
import type { Activity, GameStats } from '@mini/contracts'
import { Problem } from '../publishing/problem'

export class ActivityLog {
  constructor(private db: Database) {}
  async live(id: string, snapshot?: string) {
    const [row] = await this.db.select({ live: games.live }).from(games).where(eq(games.id, id))
    if (!row?.live || (snapshot !== undefined && snapshot !== row.live))
      throw new Problem('游戏已下架或版本已更新', 404)
    return row.live
  }
  async mark(game: string, card: string, kind: Activity) {
    if (
      typeof card !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(card) ||
      !['exposure', 'swipe', 'error'].includes(kind)
    )
      throw new Problem('无效的浏览事件', 400)
    await this.db.insert(impressions).values({ card, game, kind }).onConflictDoNothing()
  }
  async start(game: string, owner: string | null, snapshot: string) {
    if (!snapshot || typeof snapshot !== 'string') throw new Problem('缺少游戏快照', 400)
    await this.live(game, snapshot)
    const id = randomUUID()
    await this.db.insert(runs).values({ id, owner, game, snapshot })
    return { id }
  }
  async record(id: string, owner: string | null, millis: unknown, finished: unknown) {
    if (
      typeof millis !== 'number' ||
      !Number.isSafeInteger(millis) ||
      millis < 0 ||
      millis > 86400000 ||
      typeof finished !== 'boolean'
    )
      throw new Problem('无效的游玩记录', 400)
    const updated = await this.db
      .update(runs)
      .set({
        millis: sql`greatest(millis,least(${millis}::int,(extract(epoch from (now()-started))*1000+2000)::bigint))`,
        finished,
      })
      .where(
        and(
          eq(runs.id, id),
          owner ? eq(runs.owner, owner) : isNull(runs.owner),
          eq(runs.finished, false),
          sql`started>now()-interval '1 day'`,
        ),
      )
      .returning({ id: runs.id })
    if (!updated.length) throw new Problem('游玩记录已结束', 409)
  }
  async pin(game: string, on: unknown) {
    if (typeof on !== 'boolean') throw new Problem('无效的置顶设置', 400)
    await this.live(game)
    if (on) await this.db.insert(pins).values({ game }).onConflictDoNothing()
    else await this.db.delete(pins).where(eq(pins.game, game))
  }
  async stats() {
    const rows = await this.db.execute<GameStats>(sql`
 SELECT g.id,v.manifest->>'title' AS title,p.game IS NOT NULL AS pinned,
 coalesce(sum(c.value) FILTER (WHERE c.metric='exposure'),0)::float8 AS views,
 coalesce(sum(c.value) FILTER (WHERE c.metric='swipe'),0)::float8 AS swipes,
 coalesce(sum(c.value) FILTER (WHERE c.metric='error'),0)::float8 AS errors,
 coalesce(sum(c.value) FILTER (WHERE c.metric='play'),0)::float8 AS plays,
 coalesce(sum(c.value) FILTER (WHERE c.metric='millis'),0)::float8 AS millis,
 coalesce(sum(c.value) FILTER (WHERE c.metric='finish'),0)::float8 AS finishes,
 coalesce(sum(c.value) FILTER (WHERE c.metric='like'),0)::float8 AS likes,
 coalesce(sum(c.value) FILTER (WHERE c.metric='favorite'),0)::float8 AS favorites
 FROM games g JOIN versions v ON v.snapshot=g.live LEFT JOIN pins p ON p.game=g.id
 LEFT JOIN game_counts c ON c.game=g.id GROUP BY g.id,v.snapshot,p.game ORDER BY g.position`)
    const [row] = await this.db.select({ accounts: sql<number>`count(*)::int` }).from(players)
    return { games: rows.rows, accounts: row.accounts }
  }
}
