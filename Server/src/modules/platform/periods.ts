import { sql } from 'drizzle-orm'
import {
  leaderboardSize,
  isBoardPeriod,
  type PlatformRules,
  type PlatformRequest,
  type PlatformResult,
  type PlatformBoard,
} from '@mini/contracts'
import type { Database } from '../../infrastructure/database'
import { Problem } from '../publishing/problem'
type Db = Pick<Database, 'execute'>
type Award = Extract<PlatformRequest, { kind: 'award' }>

// Caller holds the owner's sdk_write_limits row. Serialize duplicate receipts before advancing totals.
export async function credit(
  db: Db,
  snapshot: string,
  owner: string,
  rules: PlatformRules,
  input: Award,
): Promise<PlatformResult> {
  const rule = rules.achievements.find((a) => a.id === input.award)
  if (
    !rule ||
    !['event', 'count', 'collect'].includes(rule.kind ?? '') ||
    (rule.kind !== 'count' && input.amount !== 1)
  )
    throw new Problem('无效的成就类型或增量', 400)
  const key = rule.kind === 'event' ? 'once' : input.eventId
  const where = sql`snapshot=${snapshot} AND owner=${owner} AND award=${input.award}`
  const seen = await db.execute<{ amount: number }>(
    sql`SELECT amount FROM sdk_award_events WHERE ${where} AND event_id=${key}`,
  )
  if (seen.rows.length && seen.rows[0].amount !== input.amount)
    throw new Problem('该事件已记录其他增量', 409)
  let total =
    (await db.execute<{ total: number }>(sql`SELECT total FROM sdk_totals WHERE ${where}`)).rows[0]
      ?.total ?? 0
  const added = !seen.rows.length && total < rule.threshold
  if (added) {
    await db.execute(
      sql`INSERT INTO sdk_award_events VALUES(${snapshot},${owner},${input.award},${key},${input.amount})`,
    )
    total = Math.min(rule.threshold, total + input.amount)
    await db.execute(sql`INSERT INTO sdk_totals VALUES(${snapshot},${owner},${input.award},${total})
    ON CONFLICT(snapshot,owner,award) DO UPDATE SET total=excluded.total`)
  }
  return { kind: 'award', earned: total >= rule.threshold, total, added }
}
export async function recordPeriods(
  db: Db,
  run: string,
  b: PlatformBoard,
  score: number,
  replay: boolean,
) {
  const best = b.order === 'asc' ? sql`least` : sql`greatest`
  const saved = await db.execute<{
    score: number
  }>(sql`INSERT INTO sdk_score_receipts VALUES(${run},${b.id},${score})
  ON CONFLICT(run,board) DO UPDATE SET score=${best}(sdk_score_receipts.score,excluded.score)
  WHERE NOT ${replay} OR sdk_score_receipts.score=excluded.score RETURNING score`)
  if (!saved.rows.length) throw new Problem('该局已有其他成绩', 409)
  await db.execute(sql`INSERT INTO sdk_periods(snapshot,owner,board,period,window_start,score,priority)
   SELECT snapshot,owner,${b.id},p,date_trunc(p,started AT TIME ZONE 'UTC')::date,${score},${b.order === 'asc' ? score : -score}
   FROM runs CROSS JOIN (VALUES ('day'),('week'),('month')) AS buckets(p) WHERE id=${run}
   ON CONFLICT(snapshot,owner,board,period,window_start) DO UPDATE SET
     score=excluded.score, priority=excluded.priority, achieved=excluded.achieved WHERE excluded.priority<sdk_periods.priority`)
}
export async function boardPage(
  db: Db,
  snapshot: string,
  owner: string,
  board: string,
  period: unknown,
  following: boolean,
): Promise<PlatformResult> {
  if (!isBoardPeriod(period)) throw new Problem('无效的榜单周期', 400)
  if (following && !owner) throw new Problem('登录后查看关注榜', 401)
  const from = period === 'all' ? sql`sdk_bests` : sql`sdk_periods`
  const window =
    period === 'all'
      ? sql.empty()
      : sql`AND b.period=${period} AND b.window_start=date_trunc(${period},now() AT TIME ZONE 'UTC')::date`
  const where = sql`b.snapshot=${snapshot} AND b.board=${board} ${window}`
  const scope = following
    ? sql`AND (b.owner=${owner} OR EXISTS(SELECT 1 FROM follows f WHERE f.owner=${owner} AND f.target=b.owner))`
    : sql.empty()
  const top = await db.execute<{ owner: string; name: string; score: number }>(sql`
 SELECT b.owner,p.name,b.score FROM ${from} b JOIN players p ON p.id=b.owner WHERE ${where}
   ${scope} AND fp_board_allowed(${owner},b.owner) ORDER BY b.priority,b.achieved,b.owner LIMIT ${leaderboardSize}`)
  const entries = top.rows.map((r) => ({ name: r.name, score: r.score, mine: r.owner === owner }))
  const best =
    entries.find((e) => e.mine)?.score ??
    (owner
      ? (
          await db.execute<{ score: number }>(
            sql`SELECT score FROM ${from} b WHERE ${where} AND b.owner=${owner}`,
          )
        ).rows[0]?.score
      : null) ??
    null
  return { kind: 'board', entries, best }
}
