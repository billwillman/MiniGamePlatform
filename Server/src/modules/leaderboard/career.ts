import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import {
  careerLimit,
  newMilestones,
  type Career,
  type CareerTotals,
  type GameRecord,
} from '@mini/contracts'

// Called only for a previously unscored attempt, in the same transaction as the best score.
export async function recordResult(
  tx: Pick<Database, 'execute'>,
  owner: string,
  game: string,
  snapshot: string,
  score: number,
  maxScore: number,
) {
  const title = await tx.execute<{
    rounds: number
  }>(sql`INSERT INTO challenge_games(owner,game,last_snapshot,latest,rounds)
 VALUES(${owner},${game},${snapshot},${score},1)
 ON CONFLICT(owner,game) DO UPDATE SET last_snapshot=excluded.last_snapshot,latest=excluded.latest,
 rounds=challenge_games.rounds+1,played=clock_timestamp() RETURNING rounds`)
  const delta: CareerTotals = {
    rounds: 1,
    games: Number(title.rows[0].rounds === 1),
    halves: Number(score * 2 >= maxScore),
    perfects: Number(score === maxScore),
  }
  // PostgreSQL checks the candidate insert before ON CONFLICT. A brand-new
  // owner always has one game. Only an existing owner can have a zero delta.
  const counters =
    await tx.execute<CareerTotals>(sql`INSERT INTO challenge_totals(owner,rounds,games,halves,perfects)
 VALUES(${owner},1,1,${delta.halves},${delta.perfects})
 ON CONFLICT(owner) DO UPDATE SET rounds=challenge_totals.rounds+1,
 games=challenge_totals.games+${delta.games}, halves=challenge_totals.halves+excluded.halves,
 perfects=challenge_totals.perfects+excluded.perfects RETURNING rounds,games,halves,perfects`)
  return newMilestones(counters.rows[0], delta)
}

export class Careers {
  private pending = new Map<string, Promise<Career>>()
  constructor(private db: Database) {}
  invalidate(owner: string) {
    this.pending.delete(owner)
  }
  read(owner: string) {
    const existing = this.pending.get(owner)
    if (existing) return existing
    const work = this.query(owner).finally(() => {
      if (this.pending.get(owner) === work) this.pending.delete(owner)
    })
    this.pending.set(owner, work)
    return work
  }
  private async query(owner: string): Promise<Career> {
    // One statement gives totals and the bounded game list the same database snapshot.
    const data = await this.db.execute<{ totals: CareerTotals; records: GameRecord[] }>(sql`
 SELECT json_build_object('rounds',t.rounds,'games',t.games,'perfects',t.perfects,'halves',t.halves) AS totals,
 (SELECT json_agg(json_build_object(
   'title',CASE WHEN g.live IS NULL THEN '已下架游戏' ELSE v.manifest->>'title' END,
   'version',v.number, 'rounds',r.rounds, 'latest',r.latest, 'best',b.score,
   'maxScore',(v.manifest->'challenge'->>'maxScore')::int,
   'current',g.live IS NOT DISTINCT FROM r.last_snapshot) ORDER BY r.played DESC,r.game)
  FROM (SELECT * FROM challenge_games WHERE owner=${owner}
   ORDER BY played DESC,game LIMIT ${careerLimit}) r
  JOIN games g ON g.id=r.game
  JOIN versions v ON v.snapshot=r.last_snapshot AND v.game=r.game
  JOIN game_bests b ON b.snapshot=r.last_snapshot AND b.owner=r.owner) AS records
 FROM challenge_totals t WHERE t.owner=${owner}`)
    return {
      version: 1,
      totals: data.rows[0]?.totals ?? { rounds: 0, games: 0, halves: 0, perfects: 0 },
      records: data.rows[0]?.records ?? [],
    }
  }
}
