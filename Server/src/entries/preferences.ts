import { Hono } from 'hono'
import { sql } from 'drizzle-orm'
import { isId } from '@mini/contracts'
import type { Database } from '../infrastructure/database'
import type { Access } from '../modules/accounts/access'
import { analysis, permitted } from '../modules/feed/quality'
import { Problem } from '../modules/publishing/problem'
export function preferencesRoutes(db: Database, access: Access) {
  const api = new Hono(),
    ops = new Hono()
  async function choices() {
    return (
      await db.execute<{
        genre: string
      }>(sql`SELECT DISTINCT v.manifest->>'genre' genre FROM directory_cards d
      JOIN versions v ON d.snapshot=v.snapshot ORDER BY 1 LIMIT 100`)
    ).rows.map((r) => r.genre)
  }
  api.post('/preferences/available', async (c) => {
    const owner = await access.actor(c),
      ids = (await c.req.json())?.ids
    if (!Array.isArray(ids) || ids.length > 100 || !ids.every(isId)) throw new Problem('无效列表', 400)
    if (!owner) return c.json({ ids })
    const result = await db.execute<{
      id: string
    }>(sql`SELECT g.id FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) x(id)
       JOIN directory_cards g ON g.id=x.id WHERE ${permitted(owner)}`)
    return c.json({ ids: result.rows.map((row) => row.id) })
  })
  api.get('/preferences', async (c) => {
    const owner = await access.requirePlayer(c)
    const {
      rows: [pref],
    } = await db.execute<{ enabled: boolean; genres: string[] }>(
      sql`SELECT enabled,genres FROM player_interests WHERE owner=${owner}`,
    )
    const muted =
      await db.execute(sql`SELECT g.id,coalesce(v.manifest->>'title',g.id) title FROM muted_games m JOIN games g ON g.id=m.game
      LEFT JOIN versions v ON v.snapshot=g.live WHERE m.owner=${owner} ORDER BY g.id LIMIT 100`)
    return c.json({
      enabled: pref?.enabled ?? true,
      genres: pref?.genres ?? [],
      choices: await choices(),
      muted: muted.rows,
    })
  })
  api.post('/preferences', async (c) => {
    const owner = await access.requirePlayer(c),
      body = await c.req.json(),
      genres = body?.genres
    if (!Array.isArray(genres) || genres.length > 8 || typeof body?.enabled !== 'boolean')
      throw new Problem('最多选择 8 个分类', 400)
    const allowed = await choices()
    if (genres.some((g) => !allowed.includes(g))) throw new Problem('分类已更新，请刷新', 409)
    await db.execute(sql`INSERT INTO player_interests(owner,enabled,genres) VALUES(${owner},${body.enabled},${JSON.stringify([...new Set(genres)])}::jsonb)
      ON CONFLICT(owner) DO UPDATE SET enabled=excluded.enabled,genres=excluded.genres`)
    return c.json({ ok: true })
  })
  api.post('/preferences/mute', async (c) => {
    const owner = await access.requirePlayer(c),
      body = await c.req.json(),
      game = body?.game
    if (!isId(game) || typeof body?.on !== 'boolean') throw new Problem('请选择有效作品', 400)
    if (!body.on) await db.execute(sql`DELETE FROM muted_games WHERE owner=${owner} AND game=${game}`)
    else
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM players WHERE id=${owner} FOR UPDATE`)
        const { rows } = await tx.execute(sql`INSERT INTO muted_games(owner,game)
      SELECT ${owner},id FROM directory_cards WHERE id=${game} AND
      (EXISTS(SELECT FROM muted_games WHERE owner=${owner} AND game=${game}) OR
        (SELECT count(*) FROM muted_games WHERE owner=${owner})<100)
      ON CONFLICT(owner,game) DO UPDATE SET game=excluded.game RETURNING game`)
        if (!rows.length) throw new Problem('作品已下架或已达到 100 款上限', 409)
      })
    return c.json({ ok: true })
  })
  ops.get('/analysis', async (c) => {
    await access.requireOperator(c)
    return c.json(await analysis(db))
  })
  return { api, ops }
}
