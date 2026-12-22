import { sql } from 'drizzle-orm'
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isId, type DiscoveryPage } from '@mini/contracts'
import type { Database } from '../../infrastructure/database'
import type { Access } from '../accounts/access'
import { Problem } from '../publishing/problem'
import { admission } from '../../infrastructure/admission'
import { analysis, permitted } from './quality'

const lang = (x: string | undefined) => (x === 'ja' || x === 'en' ? x : 'zh-CN')
export async function sampleSearch(
  db: Database,
  user: string,
  query: Record<string, string>,
  result: DiscoveryPage,
) {
  // No user text is stored. Only exact matches to a visible catalog title may enter public trends.
  if (
    !user ||
    !query.q?.trim() ||
    query.before ||
    query.owner ||
    query.channel !== 'recommended' ||
    !/^[a-f0-9-]{36}$/.test(query.searchId ?? '')
  )
    return
  const exact = result.items.find((g) => g.title.toLowerCase() === query.q.trim().toLowerCase())
  await db.execute(sql`WITH expired AS (
   DELETE FROM discovery_samples WHERE id IN (
     SELECT id FROM discovery_samples WHERE created<now()-interval '7 days'
     ORDER BY created LIMIT 8 FOR UPDATE SKIP LOCKED))
 INSERT INTO discovery_samples(id,owner,lang,matched,total)
 SELECT ${query.searchId},${user},${lang(query.lang)},${exact?.id ?? null},${result.items.length}
 WHERE NOT EXISTS(SELECT 1 FROM discovery_samples WHERE owner=${user} AND created>now()-interval '1 minute' OFFSET 30)
 ON CONFLICT DO NOTHING`)
}
export function mountTrends(db: Database, access: Access, api: Hono) {
  api.get('/trending', admission(12), async (c) => {
    const owner = await access.actor(c)
    const locale = lang(c.req.query('lang'))
    const trends = await db.execute(sql`WITH recent AS (SELECT matched,owner FROM discovery_samples
    WHERE lang=${locale} AND created>now()-interval '1 day' ORDER BY created DESC LIMIT 10000),
   hot AS(SELECT matched,count(DISTINCT owner) AS users FROM recent WHERE matched IS NOT NULL
    GROUP BY matched HAVING count(DISTINCT owner)>=3)
   SELECT g.id,coalesce(v.manifest->'locales'->${locale}::text->>'title',v.manifest->>'title') AS title
   FROM hot JOIN directory_cards g ON g.id=hot.matched JOIN versions v ON v.snapshot=g.snapshot
   WHERE ${permitted(owner)} ORDER BY users DESC,g.id LIMIT 5`)
    return c.json(trends.rows)
  })
  api.post('/search-click', async (c) => {
    const owner = await access.requirePlayer(c)
    const id = (await c.req.json())?.id
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Problem('无效搜索记录')
    await db.execute(sql`UPDATE discovery_samples SET opened=true WHERE id=${id} AND owner=${owner}
   AND created>now()-interval '30 minutes' AND total>0 AND NOT opened`)
    return c.json({ ok: true })
  })
}
export function mountInsights(db: Database, access: Access, review: Hono) {
  review.get('/insights', admission(4), async (c) => {
    const { rows: search } =
      await db.execute(sql`SELECT lang,count(*)::int total,count(*) FILTER(WHERE total=0)::int empty,count(*) FILTER(WHERE opened)::int opened
    FROM (SELECT lang,total,opened FROM discovery_samples WHERE created>now()-interval '7 days' ORDER BY created DESC LIMIT 50000) d GROUP BY lang ORDER BY lang`)
    const { rows: experiment } =
      await db.execute(sql`SELECT variant,count(*)::int AS players,count(*) FILTER(WHERE EXISTS(
     SELECT 1 FROM runs r WHERE r.owner=f.owner AND r.game=f.first_game AND r.started>=f.created
     AND r.started<f.created+interval '30 minutes'))::int AS started
    FROM (SELECT * FROM feed_assignment WHERE created BETWEEN now()-interval '7 days' AND now()-interval '30 minutes'
    ORDER BY created DESC LIMIT 10000) f GROUP BY variant ORDER BY variant`)
    const ids = (await analysis(db)).games.map((r) => r.id)
    const { rows: edits } = await db.execute(
      sql`SELECT e.* FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) g(game)
      CROSS JOIN LATERAL (
       SELECT q.id::text AS revision,q.game,q.rating,q.reason,q.actor,q.created FROM quality_edits q
       WHERE q.game=g.game ORDER BY q.id DESC LIMIT 1
      ) e`,
    )
    return c.json({ search, experiment, edits })
  })
  review.post('/insights/:id', admission(2), bodyLimit({ maxSize: 2048 }), async (c) => {
    const game = c.req.param('id'),
      actor = await access.requireOperator(c),
      data = await c.req.json()
    if (
      !isId(game) ||
      !data ||
      typeof data.previous !== 'string' ||
      typeof data.reason !== 'string' ||
      data.reason.trim().length < 1 ||
      data.reason.length > 200 ||
      (data.rating !== null && (!Number.isInteger(data.rating) || data.rating < 0 || data.rating > 100))
    )
      throw new Problem('请填写 0–100 的评分或恢复默认，并提供操作原因')
    const revision = await db.transaction(async (tx) => {
      if (
        !(await tx.execute(sql`SELECT 1 FROM games WHERE id=${game} AND live IS NOT NULL FOR UPDATE`))
          .rows.length
      )
        throw new Problem('作品未推荐', 409)
      const [latest] = (
        await tx.execute(
          sql`SELECT id::text AS revision FROM quality_edits WHERE game=${game} ORDER BY id DESC LIMIT 1`,
        )
      ).rows
      if ((latest?.revision ?? '0') !== data.previous) throw new Problem('评分已变化，请刷新', 409)
      const [entry] = (
        await tx.execute(
          sql`INSERT INTO quality_edits(game,actor,rating,reason) VALUES(${game},${actor},${data.rating},${data.reason.trim()}) RETURNING id::text AS revision`,
        )
      ).rows
      return entry.revision
    })
    return c.json({ revision })
  })
}
