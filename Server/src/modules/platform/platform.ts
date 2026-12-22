import { sql } from 'drizzle-orm'
import {
  isId,
  leaderboardSize,
  readPlatformRequest,
  type LevelStats,
  type PlatformBoard,
  type PlatformResult,
  type PlatformRules,
} from '@mini/contracts'
import type { Database } from '../../infrastructure/database'
import { Problem } from '../publishing/problem'

import { credit, recordPeriods, boardPage } from './periods'
const extended = import.meta.env.VITE_P50 === '1'
type Db = Pick<Database, 'execute'>
type Entry = { owner: string; name: string; score: number }
type Best = { board: string; score: number }

function version(game: string, snapshot: unknown) {
  if (!isId(game) || typeof snapshot !== 'string' || !/^[a-f0-9]{64}$/.test(snapshot))
    throw new Problem('无效的游戏版本', 400)
  return snapshot
}

async function live(db: Db, game: string, snapshot: string, lock = false) {
  const { rows } = await db.execute<{ rules: PlatformRules | null }>(sql`
    SELECT v.manifest->'sdk' AS rules FROM games g JOIN versions v ON g.live=v.snapshot AND g.id=v.game
    WHERE g.id=${game} AND g.live=${snapshot} AND v.approved
    ${lock ? sql`FOR SHARE OF g` : sql.empty()}`)
  if (!rows.length) throw new Problem('版本已更新或下架', 409)
  if (rows[0].rules?.version !== 2) throw new Problem('当前版本没有配置游戏服务', 404)
  return rows[0].rules
}

function boardRule(rules: PlatformRules, id: unknown) {
  const board = rules.boards.find((item) => item.id === id)
  if (!board) throw new Problem('未定义的排行榜', 400)
  return board
}

// Derive score and level awards from monotonic facts. Event totals are merged on read.
function unlocked(rules: PlatformRules, scores: Best[], levels: LevelStats[] = []) {
  return rules.achievements
    .filter((a) => {
      if ('level' in a) {
        const row = levels.find((l) => l.level === a.level)
        return row && row[a.kind] >= a.threshold
      }
      if (!('board' in a)) return false
      const score = scores.find((s) => s.board === a.board)
      return (
        score &&
        (boardRule(rules, a.board).order === 'asc'
          ? score.score <= a.threshold
          : score.score >= a.threshold)
      )
    })
    .map((a) => a.id)
}

async function budget(db: Db, owner: string) {
  const window = sql`sdk_write_limits.started <= statement_timestamp() - interval '10 seconds'`
  const { rows } = await db.execute(sql`
    INSERT INTO sdk_write_limits(owner,started,writes) VALUES(${owner},statement_timestamp(),1)
    ON CONFLICT(owner) DO UPDATE SET
      started=CASE WHEN ${window} THEN excluded.started ELSE sdk_write_limits.started END,
      writes=CASE WHEN ${window} THEN 1 ELSE sdk_write_limits.writes+1 END
    WHERE ${window} OR sdk_write_limits.writes<48 RETURNING writes`)
  if (!rows.length) throw new Problem('上报过于频繁，请稍后重试', 429)
}

async function submit(db: Db, snapshot: string, owner: string, board: PlatformBoard, score: number) {
  const priority = board.order === 'asc' ? score : -score
  const result = await db.execute<{ score: number }>(sql`
    INSERT INTO sdk_bests(snapshot,owner,board,score,priority)
    VALUES(${snapshot},${owner},${board.id},${score},${priority})
    ON CONFLICT(snapshot,owner,board) DO UPDATE SET
      score=excluded.score, priority=excluded.priority, achieved=excluded.achieved
    WHERE excluded.priority<sdk_bests.priority RETURNING score`)
  if (result.rows.length) return score
  return (
    await db.execute<{ score: number }>(sql`
    SELECT score FROM sdk_bests WHERE snapshot=${snapshot} AND owner=${owner} AND board=${board.id}
  `)
  ).rows[0].score
}

async function recordLevel(
  db: Db,
  snapshot: string,
  owner: string,
  run: string,
  level: string,
  passed: boolean,
  duration: number,
  attempt = 1,
) {
  const v2 = import.meta.env.VITE_NEXT === '1'
  if (!v2 && attempt !== 1) throw new Problem('当前版本不支持多次尝试', 400)
  const inserted = await db.execute(sql`
    INSERT INTO sdk_level_results(run,level,passed,duration${v2 ? sql`,attempt` : sql.empty()})
    VALUES(${run},${level},${passed},${duration}${v2 ? sql`,${attempt}` : sql.empty()})
    ON CONFLICT DO NOTHING RETURNING run`)
  if (!inserted.rows.length) {
    const match = await db.execute(sql`
      SELECT 1 FROM sdk_level_results WHERE run=${run} AND level=${level}
        ${v2 ? sql`AND attempt=${attempt}` : sql.empty()}
        AND passed=${passed} AND duration=${duration}`)
    if (!match.rows.length) throw new Problem('该次尝试已提交不同的结果', 409)
    return
  }
  await db.execute(sql`
    INSERT INTO sdk_levels(snapshot,owner,level,attempts,clears,best_ms)
    VALUES (${snapshot},${owner},${level},1,${passed ? 1 : 0},${passed ? duration : null})
    ON CONFLICT (snapshot,owner,level) DO UPDATE SET
      attempts=sdk_levels.attempts+1, clears=sdk_levels.clears+excluded.clears,
      best_ms=least(sdk_levels.best_ms,excluded.best_ms)`)
  await db.execute(sql`
    INSERT INTO sdk_level_counts(snapshot,level,shard,attempts,clears)
    VALUES (${snapshot},${level},hashtext(${run}) & 31,1,${passed ? 1 : 0})
    ON CONFLICT (snapshot,level,shard) DO UPDATE SET
      attempts=sdk_level_counts.attempts+1, clears=sdk_level_counts.clears+excluded.clears`)
}

export class Platform {
  private reading = new Map<string, Promise<Entry[]>>()
  constructor(private db: Database) {}

  // Coalesce overlapping public queries only. No stale cache across instances
  // and no actor-specific values in a shared response.
  private top(snapshot: string, board: string) {
    const key = snapshot + ':' + board
    const pending = this.reading.get(key)
    if (pending) return pending
    const task = this.db
      .execute<Entry>(
        sql`
      SELECT b.owner,p.name,b.score FROM (
        SELECT owner,score,priority,achieved FROM sdk_bests
        WHERE snapshot=${snapshot} AND board=${board}
        ORDER BY priority,achieved,owner LIMIT ${leaderboardSize}
      ) b JOIN players p ON b.owner=p.id ORDER BY b.priority,b.achieved,b.owner`,
      )
      .then((result) => result.rows)
      .finally(() => this.reading.delete(key))
    this.reading.set(key, task)
    return task
  }

  async read(
    game: string,
    raw: unknown,
    owner: string,
    board?: string,
    rivals = false,
    period = 'all',
    following = false,
  ): Promise<PlatformResult> {
    const snapshot = version(game, raw)
    const rules = await live(this.db, game, snapshot)
    if (rivals) {
      if (!owner) throw new Problem('登录后可查看好友目标', 401)
      boardRule(rules, board)
      // Bound the social join before applying the viewer-specific target permissions.
      const { rows } = await this.db.execute<{ score: number }>(sql`
        WITH peers AS (
          SELECT target FROM follows WHERE owner=${owner} ORDER BY seq DESC LIMIT 256
        )
        SELECT DISTINCT b.score,b.priority FROM peers f
        ${extended ? sql.empty() : sql`JOIN follows m ON m.owner=f.target AND m.target=${owner}`}
        JOIN sdk_bests b ON b.owner=f.target AND b.snapshot=${snapshot} AND b.board=${board}
        LEFT JOIN sdk_bests mine ON mine.owner=${owner} AND mine.snapshot=${snapshot} AND mine.board=${board}
        WHERE (mine.priority IS NULL OR b.priority<mine.priority) ${extended ? sql`AND fp_board_allowed(${owner},f.target) AND NOT EXISTS(SELECT 1 FROM player_target_optouts WHERE owner=${owner} AND game=${game})` : sql.empty()}
          AND NOT EXISTS(SELECT 1 FROM blocks WHERE owner=${owner} AND target=f.target)
          AND NOT EXISTS(SELECT 1 FROM blocks WHERE owner=f.target AND target=${owner})
          AND NOT EXISTS(SELECT 1 FROM player_reports WHERE target=f.target AND hidden IS TRUE)
        ORDER BY b.priority DESC LIMIT 5`)
      return { kind: 'rivals', targets: rows.map((r) => r.score) }
    }
    if (board !== undefined) {
      boardRule(rules, board)
      if (extended) return boardPage(this.db, snapshot, owner, board, period, following)
      const top = await this.top(snapshot, board)
      const entries = top.map((r) => ({ name: r.name, score: r.score, mine: r.owner === owner }))
      let best = entries.find((e) => e.mine)?.score ?? null
      if (owner && best === null)
        best =
          (
            await this.db.execute<{ score: number }>(sql`
        SELECT score FROM sdk_bests WHERE snapshot=${snapshot} AND owner=${owner} AND board=${board}
      `)
          ).rows[0]?.score ?? null
      return { kind: 'board', entries, best }
    }
    const scores = owner
      ? (
          await this.db.execute<Best>(sql`
      SELECT board,score FROM sdk_bests WHERE snapshot=${snapshot} AND owner=${owner}
    `)
        ).rows
      : []
    const stats = await this.db.execute<{
      level: string
      attempts: number | null
      clears: number | null
      bestMs: number | null
      totalAttempts: number
      totalClears: number
    }>(sql`
      SELECT c.level,s.attempts::float8,s.clears::float8,s.best_ms AS "bestMs",
        sum(c.attempts)::float8 AS "totalAttempts",sum(c.clears)::float8 AS "totalClears"
      FROM sdk_level_counts c LEFT JOIN sdk_levels s
        ON s.snapshot=c.snapshot AND s.level=c.level AND s.owner=${owner}
      WHERE c.snapshot=${snapshot} GROUP BY c.level,s.attempts,s.clears,s.best_ms`)
    const levels = rules.levels.map(({ id }) => {
      const row = stats.rows.find((r) => r.level === id)
      return {
        level: id,
        attempts: row?.attempts ?? 0,
        clears: row?.clears ?? 0,
        bestMs: row?.bestMs ?? null,
        totalAttempts: row?.totalAttempts ?? 0,
        totalClears: row?.totalClears ?? 0,
      }
    })
    const totals =
      extended && owner
        ? (
            await this.db.execute<{ award: string; total: number }>(
              sql`SELECT award,total FROM sdk_totals WHERE snapshot=${snapshot} AND owner=${owner}`,
            )
          ).rows
        : []
    const earned = unlocked(rules, scores, levels)
    for (const x of totals)
      if (rules.achievements.some((a) => a.id === x.award && x.total >= a.threshold))
        earned.push(x.award)
    return {
      kind: 'progress',
      unlocked: earned,
      ...(totals.length ? { totals } : {}),
      levels,
      ...(rules.ruleVersion ? { ruleVersion: rules.ruleVersion } : {}),
    }
  }

  async write(game: string, owner: string, body: unknown): Promise<PlatformResult> {
    const { snapshot: raw, run, request, replay, ruleVersion } = (body ?? {}) as Record<string, unknown>
    const snapshot = version(game, raw)
    const input = readPlatformRequest(request)
    if (
      typeof run !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(run) ||
      (input?.kind !== 'level' && input?.kind !== 'score' && !(extended && input?.kind === 'award'))
    )
      throw new Problem('无效的上报', 400)
    return this.db.transaction(async (tx): Promise<PlatformResult> => {
      const rules = await live(tx, game, snapshot, true)
      const retry = extended && replay === true
      if (retry && (input.kind !== 'score' || ruleVersion !== (rules.ruleVersion ?? 1)))
        throw new Problem('补交规则已过期', 409)
      const play = await tx.execute(sql`
        SELECT 1 FROM runs WHERE id=${run} AND owner=${owner} AND game=${game}
         AND snapshot=${snapshot} AND (NOT finished OR ${retry}) AND started>now()-interval '1 day' FOR SHARE`)
      if (!play.rows.length) throw new Problem('游玩记录已失效', 409)
      await budget(tx, owner)
      if (input.kind === 'award') return credit(tx, snapshot, owner, rules, input)
      if (input.kind === 'score') {
        const board = boardRule(rules, input.board)
        if (input.score > board.maxScore) throw new Problem('超出榜单上限', 400)
        if (extended) await recordPeriods(tx, run, board, input.score, retry)
        const best = await submit(tx, snapshot, owner, board, input.score)
        return {
          kind: 'score',
          best,
          unlocked: unlocked(rules, [{ board: board.id, score: best }]),
          ...(rules.ruleVersion ? { ruleVersion: rules.ruleVersion } : {}),
        }
      }
      if (!rules.levels.some((l) => l.id === input.level)) throw new Problem('未定义的关卡', 400)
      await recordLevel(
        tx,
        snapshot,
        owner,
        run,
        input.level,
        input.passed,
        input.durationMs,
        input.attempt,
      )
      return { kind: 'level', recorded: true }
    })
  }
}
