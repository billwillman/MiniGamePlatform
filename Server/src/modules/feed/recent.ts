import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import {
  isId,
  recentLimit,
  validRecentRevision,
  type RecentPage,
  type RecentRelease,
} from '@mini/contracts'
import { Problem } from '../publishing/problem'

export class RecentGames {
  constructor(private db: Database) {}

  async read(owner: string): Promise<RecentPage> {
    // Resolve publication and save metadata in one consistent read. Save data never leaves this query.
    const result = await this.db.execute<RecentRelease>(sql`
      SELECT d.snapshot,v.manifest,v.number,v.bytes,v.created,
        floor(extract(epoch FROM r.played)*1000)::float8 AS "playedAt",
        r.revision::text AS revision,
        CASE WHEN s.data IS NOT NULL THEN s.score END AS score
      FROM recent_games r
      JOIN directory_cards d ON d.id=r.game
      JOIN versions v ON v.snapshot=d.snapshot AND v.approved
      LEFT JOIN saves s ON s.owner=r.owner AND s.game=r.game AND s.slot='auto'
      WHERE r.owner=${owner} AND NOT r.hidden
      ORDER BY r.played DESC, r.game LIMIT ${recentLimit}
    `)
    return { version: 1, games: result.rows }
  }

  async hide(owner: string, game: unknown, revision: unknown) {
    if (!isId(game) || !validRecentRevision(revision)) throw new Problem('无效的游玩记录', 400)
    const result = await this.db.execute(sql`
      UPDATE recent_games SET hidden=true
      WHERE owner=${owner} AND game=${game} AND revision::text=${revision}
      RETURNING game
    `)
    if (!result.rows.length) throw new Problem('游玩记录已更新，请刷新列表', 409)
  }
}
