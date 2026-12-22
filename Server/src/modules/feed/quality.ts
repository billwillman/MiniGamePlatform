import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import type { Analysis, QualityRow } from '@mini/contracts'

// Aggregate sharded counters once per worker. Always resolve visibility against live rows.
const snapshots = new WeakMap<Database, { expires: number; task: Promise<Analysis> }>()
export function analysis(db: Database) {
  const cached = snapshots.get(db)
  if (cached && cached.expires > Date.now()) return cached.task
  const task = read(db).catch((e) => {
    snapshots.delete(db)
    throw e
  })
  snapshots.set(db, { expires: Date.now() + 10000, task })
  return task
}
async function read(db: Database): Promise<Analysis> {
  const { rows } = await db.execute<QualityRow>(sql`
    WITH traffic AS (
      SELECT game,sum(plays) FILTER (WHERE day>=(now() at time zone 'UTC')::date-6) AS week,
        sum(plays) FILTER (WHERE day<(now() at time zone 'UTC')::date-6) AS previous
      FROM daily_plays WHERE day>=(now() at time zone 'UTC')::date-13 GROUP BY game
    ), popular AS (
      SELECT d.id,v.manifest->>'title' title,coalesce(t.week,0)::float8 week,coalesce(t.previous,0)::float8 previous
      FROM directory_cards d JOIN versions v ON v.snapshot=d.snapshot LEFT JOIN traffic t ON t.game=d.id
      ORDER BY coalesce(t.week,0) DESC,d.position LIMIT 500
    ), metrics AS (
      SELECT game,metric,sum(value)::float8 val FROM game_counts c JOIN popular p ON p.id=c.game GROUP BY game,metric
    )
    SELECT p.*,coalesce(m.muted,0) muted,coalesce(m.play,0) plays,coalesce(m.exposure,0) views,
      coalesce(m.likes,0) likes,coalesce(m.favorite,0) favorites,coalesce(m.error,0) errors,coalesce(m.finish,0) finishes,coalesce(m.millis,0) millis
    FROM popular p
    LEFT JOIN (SELECT game,max(val) FILTER(WHERE metric='muted') muted,max(val) FILTER(WHERE metric='play') play,max(val) FILTER(WHERE metric='exposure') exposure,
      max(val) FILTER(WHERE metric='like') likes,max(val) FILTER(WHERE metric='favorite') favorite,
      max(val) FILTER(WHERE metric='error') error,max(val) FILTER(WHERE metric='finish') finish,
      max(val) FILTER(WHERE metric='millis') millis FROM metrics GROUP BY game) m ON m.game=p.id
    ORDER BY p.week DESC,p.id`)
  for (const r of rows) {
    const completion = (r.finishes + 2) / (r.plays + 5)
    const engagement = Math.min(1, (r.likes + r.favorites + 1) / (r.plays + 5))
    const friction = Math.min(1, (r.errors + r.muted) / (r.views + 5))
    r.quality = Math.round(100 * Math.max(0, 0.55 * completion + 0.45 * engagement - 0.8 * friction))
  }
  return { at: Date.now(), games: rows }
}
export function permitted(owner: string) {
  return sql`NOT EXISTS(SELECT FROM muted_games m WHERE m.game=g.id AND m.owner=${owner})
    AND NOT EXISTS(SELECT FROM game_owners a JOIN blocks b ON (b.owner=${owner} AND b.target=a.owner)
      OR (b.target=${owner} AND b.owner=a.owner) WHERE a.game=g.id)`
}
export async function personalized(db: Database, owner: string, limit: number) {
  const product = import.meta.env.VITE_P39 === '1'
  const lab = import.meta.env.VITE_P50 === '1'
  const variant = lab && owner && /^[89a-f]/.test(owner) ? 'B' : 'A'
  const signals = (await analysis(db)).games.map((r) => ({ id: r.id, q: r.quality, w: r.week }))
  const { rows } = await db.execute<{ id: string; reason: string }>(sql`
    WITH signals AS (SELECT * FROM jsonb_to_recordset(${JSON.stringify(signals)}::jsonb) s(id text,q int,w float8)),
    profile AS (SELECT genres FROM player_interests WHERE owner=${owner} AND enabled),
    options AS (SELECT NOT EXISTS(SELECT FROM player_interests WHERE owner=${owner} AND NOT enabled) AND ${owner}<>'' AS active),
    candidates AS (
      SELECT id FROM signals
      UNION (SELECT id FROM directory_cards ORDER BY position DESC LIMIT 120)
      UNION (SELECT game FROM pins ORDER BY game LIMIT 100)
      UNION (SELECT r.game FROM reactions r, options WHERE active AND r.owner=${owner} ORDER BY r.game LIMIT 100)
      UNION (SELECT o.game FROM game_owners o JOIN follows f ON f.target=o.owner,options
         WHERE active AND f.owner=${owner} ORDER BY o.game LIMIT 100)
      UNION SELECT chosen.game FROM profile, jsonb_array_elements_text(genres) AS selected(genre)
        CROSS JOIN LATERAL (SELECT v.game FROM versions v JOIN directory_cards d ON d.snapshot=v.snapshot AND d.id=v.game
         WHERE v.approved AND v.manifest->>'genre'=selected.genre ORDER BY v.game LIMIT 32) chosen
    ),
    pool AS (
      SELECT g.id,g.position,p.game IS NOT NULL pinned,active,
      ${
        product
          ? sql`least(15,coalesce(nullif(report.report->>'interactiveMs','')::float8 / 350,0)
        + greatest(0,v.bytes/1048576-4)*0.3)`
          : sql`0`
      } AS load_cost,
      coalesce(${lab ? sql`(SELECT rating FROM quality_edits WHERE game=g.id ORDER BY id DESC LIMIT 1),` : sql.empty()}s.q,31) q,coalesce(s.w,0) heat,
      EXISTS(SELECT FROM profile WHERE genres ? (v.manifest->>'genre')) interested,
      active AND EXISTS(SELECT FROM follows f WHERE f.owner=${owner} AND f.target=a.owner) following,
      active AND EXISTS(SELECT FROM reactions r WHERE r.owner=${owner} AND r.game=g.id) favorite,
      active AND EXISTS(SELECT FROM runs r WHERE r.owner=${owner} AND r.game=g.id AND r.started>now()-interval '24 hours') recent
      FROM candidates c JOIN directory_cards g ON g.id=c.id JOIN versions v ON v.snapshot=g.snapshot
      ${
        product
          ? sql`LEFT JOIN studio_trials t ON t.snapshot=g.snapshot LEFT JOIN studio_reports report
        ON report.snapshot=t.snapshot AND report.generation=t.generation`
          : sql.empty()
      }
      LEFT JOIN signals s ON g.id=s.id LEFT JOIN pins p ON p.game=g.id LEFT JOIN game_owners a ON a.game=g.id
      CROSS JOIN options WHERE ${permitted(owner)}
    ), ranked AS (
      SELECT *,row_number() OVER (ORDER BY pinned DESC,
        (interested::int*120+following::int*85+favorite::int*35-recent::int*30+q*0.5+least(25,ln(1+heat)*4)-load_cost*${variant === 'B' ? 2 : 1}) DESC,position) rank
      FROM pool
    ), exploration AS (
      SELECT id FROM ranked WHERE active AND NOT pinned AND rank>8 AND NOT favorite AND NOT recent AND q>=25
      ORDER BY heat,position DESC LIMIT 1
    ) SELECT id,CASE WHEN pinned THEN '运营精选' WHEN id IN(SELECT id FROM exploration) THEN '探索新游戏' WHEN interested THEN '感兴趣的分类' WHEN following THEN '关注的作者'
      WHEN favorite THEN '互动过的作品' WHEN heat>0 THEN '近期热门' ELSE '探索新游戏' END reason
    FROM ranked ORDER BY pinned DESC, CASE WHEN id IN(SELECT id FROM exploration) THEN 7.5 ELSE rank END LIMIT ${limit}`)
  if (lab && owner && rows.length) {
    await db
      .execute(
        sql`INSERT INTO feed_assignment(owner,variant,first_game)
      SELECT ${owner},${variant},${rows[0].id}
      WHERE NOT EXISTS (SELECT FROM feed_assignment WHERE owner=${owner} AND created>=now()-interval '7 days')
      ON CONFLICT(owner) DO UPDATE SET first_game=EXCLUDED.first_game,created=now()
      WHERE feed_assignment.created<now()-interval '7 days'`,
      )
      .catch(() => {})
  }
  return rows
}
