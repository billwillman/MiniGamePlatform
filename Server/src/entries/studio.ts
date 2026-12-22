import { sql } from 'drizzle-orm'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Database } from '../infrastructure/database'
import type { Access } from '../modules/accounts/access'
import { Problem } from '../modules/publishing/problem'
import { admission } from '../infrastructure/admission'
import { history, respond } from '../modules/publishing/rounds'
import { retention } from '../modules/feed/retention'

export function mountStudio(db: Database, access: Access, creator: Hono, review: Hono) {
  const limit = bodyLimit({ maxSize: 2048, onError: (c) => c.json({ error: '请求内容过大' }, 413) })
  const write = admission(4)
  async function target(c: Context, ops = false) {
    const id = c.req.param('id')!,
      snapshot = c.req.param('snapshot')!
    const actor = ops ? await access.requireOperator(c) : await access.requireOwner(c, id)
    const { rows } = await db.execute(
      sql`SELECT 1 FROM versions WHERE game=${id} AND snapshot=${snapshot}`,
    )
    if (!rows.length) throw new Problem('版本不存在', 404)
    return { id, snapshot, actor }
  }
  for (const [router, base, ops] of [
    [creator, '/games/:id/:snapshot', false],
    [review, '/:id/:snapshot', true],
  ] as const) {
    if (import.meta.env.VITE_P39 === '1') {
      router.get(base + '/rounds', async (c) => {
        const { id } = await target(c, ops)
        return c.json({ rounds: await history(db, id) })
      })
      router.post(base + '/rounds', write, limit, async (c) => {
        const { id, snapshot, actor } = await target(c, ops)
        await respond(db, id, snapshot, actor, ops, await c.req.json())
        return c.json({ ok: true })
      })
    }
    router.get(base + '/checks', async (c) => {
      const { snapshot } = await target(c, ops)
      const {
        rows: [check],
      } =
        await db.execute(sql`SELECT t.state,t.generation,t.queued,t.snapshot,coalesce(d.metadata->>'trailer','') AS trailer,
    m.approved,m.feedback,d.published,
    encode(t.screenshot,'base64') AS image
    FROM studio_trials t LEFT JOIN version_details d USING(snapshot) LEFT JOIN media_reviews m USING(snapshot)
    WHERE t.snapshot=${snapshot}`)
      if (!check) throw new Problem('版本尚未进入队列', 404)
      const { rows: history } = await db.execute(
        sql`SELECT generation,created,report FROM studio_reports WHERE snapshot=${snapshot} AND generation<=${check.generation} ORDER BY generation DESC LIMIT 5`,
      )
      return c.json({ ...check, history })
    })
    router.post(base + '/retest', write, limit, async (c) => {
      const { snapshot } = await target(c, ops)
      const generation = (await c.req.json())?.generation
      if (!Number.isSafeInteger(generation)) throw new Problem('请刷新报告', 400)
      const { rows } =
        await db.execute(sql`UPDATE studio_trials SET state='queued',generation=generation+1,queued=now(),tries=0,screenshot=null,
     expires=null,lease=null WHERE snapshot=${snapshot} AND generation=${generation} AND state IN ('pass','failed')
     AND queued<now()-interval '3 seconds' RETURNING generation,state`)
      if (!rows.length) throw new Problem('试跑中或请求太频繁，请稍后刷新', 409)
      return c.json(rows[0])
    })
  }
  review.post('/:id/:snapshot/media', write, limit, async (c) => {
    const { snapshot, actor, id } = await target(c, true)
    const data = await c.req.json()
    if (
      typeof data?.approved !== 'boolean' ||
      typeof data.trailer !== 'string' ||
      !data.trailer ||
      typeof data.feedback !== 'string' ||
      data.feedback.length > 240 ||
      (!data.approved && !data.feedback.trim())
    )
      throw new Problem('请填写有效审核意见', 400)
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM games WHERE id=${id} FOR UPDATE`)
      const { rows } =
        await tx.execute(sql`INSERT INTO media_reviews(snapshot,trailer,approved,actor,feedback)
     SELECT snapshot,metadata->>'trailer',${data.approved},${actor},${data.feedback.trim()} FROM version_details
     WHERE snapshot=${snapshot} AND NOT published AND metadata->>'trailer'=${data.trailer}
     ON CONFLICT(snapshot) DO UPDATE SET approved=excluded.approved,actor=excluded.actor,feedback=excluded.feedback,created=now()
     WHERE NOT media_reviews.approved RETURNING snapshot`)
      if (!rows.length) throw new Problem('预告片或状态已变化，请刷新后复核', 409)
    })
    return c.json({ ok: true })
  })
  creator.get('/games/:id/:snapshot/insights', async (c) => {
    const { snapshot } = await target(c)
    const {
      rows: [summary],
    } =
      await db.execute(sql`SELECT coalesce(sum(starts),0)::float8 AS starts,coalesce(sum(finishes),0)::float8 AS finishes,
     (SELECT coalesce(sum(opens),0)::float8 FROM community_counts WHERE snapshot=${snapshot}) AS community
     FROM studio_runs WHERE snapshot=${snapshot}`)
    const { rows: levels } =
      await db.execute(sql`WITH counts AS (SELECT level,sum(attempts)::float8 AS attempts,sum(clears)::float8 AS clears
     FROM sdk_level_counts WHERE snapshot=${snapshot} GROUP BY level),
     progress AS (SELECT level,sum(entries)::float8 AS entries,sum(completed)::float8 AS completed FROM studio_levels
     WHERE snapshot=${snapshot} GROUP BY level)
     SELECT level,attempts,clears,entries,completed,attempts-entries AS retries,entries-completed AS unresolved
     FROM counts JOIN progress USING(level) ORDER BY level LIMIT 100`)
    return c.json({
      snapshot,
      ...summary,
      levels,
      cohorts: import.meta.env.VITE_P39 === '1' ? await retention(db, snapshot) : undefined,
    })
  })
  creator.post('/games/:id/:snapshot/link', write, limit, async (c) => {
    const { snapshot, actor, id } = await target(c)
    const wish = (await c.req.json())?.wish
    if (typeof wish !== 'string' || !/^[1-9]\d{0,18}$/.test(wish) || BigInt(wish) > 9223372036854775807n)
      throw new Problem('请填写愿望编号', 400)
    await db.transaction(async (tx) => {
      const { rows } =
        await tx.execute(sql`SELECT w.owner FROM wishes w,game_channels c JOIN game_owners o USING(game)
       WHERE c.game=${id} AND c.community=${snapshot} AND NOT c.blocked AND o.owner=${actor} AND w.id=${wish}
       AND w.state IN ('published','planned','delivered') AND NOT EXISTS(SELECT FROM player_reports WHERE target=w.owner AND hidden)
       AND NOT EXISTS(SELECT FROM blocks b WHERE (b.target=w.owner AND b.owner=${actor}) OR (b.target=${actor} AND b.owner=w.owner))
       FOR SHARE OF c,w`)
      if (!rows.length) throw new Problem('愿望未公开或版本不是当前社区版', 409)
      await tx.execute(
        sql`INSERT INTO wish_links(wish,recipient,game,snapshot) VALUES(${wish},${rows[0].owner},${id},${snapshot}) ON CONFLICT DO NOTHING`,
      )
    })
    return c.json({ ok: true })
  })
}
