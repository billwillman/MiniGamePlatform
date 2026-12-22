import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import { Problem } from '../publishing/problem'
import { nonce } from '../social/works'

export async function sample(db: Database, input: Record<string, unknown>) {
  const { device, kind, elapsed, ready, returning } = input
  if (
    (device !== 'mobile' && device !== 'desktop') ||
    (kind !== 'first' && kind !== 'community' && kind !== 'switch') ||
    typeof ready !== 'boolean' ||
    typeof returning !== 'boolean' ||
    !Number.isInteger(elapsed) ||
    Number(elapsed) < 0 ||
    Number(elapsed) > 120000
  )
    throw new Problem('无效的体验数据', 400)
  await db.execute(sql`INSERT INTO player_quality(nonce,device,kind,ready,elapsed,returning_device)
    VALUES(${nonce(input.nonce)},${device},${kind},${ready},${elapsed},${returning})
    ON CONFLICT DO NOTHING`)
}
export async function overview(db: Database) {
  return (
    await db.execute(sql`SELECT device,kind,count(*)::float8 AS samples,
    round(avg(ready::int)*100,1)::float8 AS success,
    round(avg(returning_device::int)*100,1)::float8 AS "returning",
    percentile_disc(0.95) WITHIN GROUP (ORDER BY elapsed) FILTER(WHERE ready) AS p95
    FROM player_quality WHERE created>now()-interval '24 hours' GROUP BY device,kind ORDER BY device,kind`)
  ).rows
}
