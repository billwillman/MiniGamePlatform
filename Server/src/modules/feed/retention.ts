import { sql } from 'drizzle-orm'
import type { ReturnCohort } from '@mini/contracts'
import type { Database } from '../../infrastructure/database'

// Every query has a hard sample cap. Coalesce concurrent requests after authorization.
const inflight = new WeakMap<Database, Map<string, Promise<ReturnCohort[]>>>()
export function retention(db: Database, snapshot: string) {
  const cache = inflight.get(db) ?? new Map<string, Promise<ReturnCohort[]>>()
  inflight.set(db, cache)
  const existing = cache.get(snapshot)
  if (existing) return existing
  const task = db
    .execute<ReturnCohort>(
      sql`WITH recent AS MATERIALIZED (
    SELECT level,began,owner,run FROM return_cohorts WHERE snapshot=${snapshot}
    ORDER BY began DESC,level,owner LIMIT 4096
  ), visits AS (
    SELECT c.level,c.began,r.started-c.began AS delay,now()-c.began AS age
    FROM recent c LEFT JOIN LATERAL (
      SELECT started FROM runs WHERE snapshot=${snapshot} AND owner=c.owner
        AND started>c.began AND started<=c.began+interval '168 hours' AND id<>c.run
      ORDER BY started LIMIT 1
    ) r ON true
  )
  SELECT level,count(*)::int AS players,
    count(*) FILTER(WHERE age>=interval '24 hours')::int AS day,
    count(*) FILTER(WHERE age>=interval '168 hours')::int AS week,
    count(*) FILTER(WHERE age>=interval '24 hours' AND (delay IS NULL OR delay>interval '24 hours'))::int AS "dayLost",
    count(*) FILTER(WHERE age>=interval '168 hours' AND delay IS NULL)::int AS "weekLost"
  FROM visits GROUP BY level ORDER BY level`,
    )
    .then((x) => x.rows)
    .finally(() => cache.delete(snapshot))
  cache.set(snapshot, task)
  return task
}
