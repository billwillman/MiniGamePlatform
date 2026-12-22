import { createHash } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { sql } from 'drizzle-orm'
import { milestones, isId, type CareerTotals } from '@mini/contracts'
import type { Database } from '../infrastructure/database'
import type { Access } from '../modules/accounts/access'
import { admission } from '../infrastructure/admission'
import { Problem } from '../modules/publishing/problem'

const invalid = () => new Problem('请检查设置', 400)
const stale = () => new Problem('状态已更新，请重新打开设置', 409)
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v)
const scopes = ['all', 'mutual', 'private']
const trophies = (row?: CareerTotals) =>
  milestones.filter((x) => (row?.[x.metric] ?? 0) >= x.target).map((x) => x.id)

export function identityRoutes(
  db: Database,
  access: Access,
  token: (c: Context) => string,
  local: boolean,
) {
  const api = new Hono()
  const digest = (c: Context) => createHash('sha256').update(token(c)).digest('hex')
  const owner = (c: Context) => access.requirePlayer(c)
  api.use('*', admission(24))
  api.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    if (c.req.method === 'POST' && !c.req.header('x-player')) throw new Problem('请先登录', 401)
    await next()
  })
  api.get('/settings', async (c) => {
    const id = await owner(c)
    const {
      rows: [data],
    } = await db.execute(sql`
   SELECT p.name, coalesce(v.playing,false) playing,coalesce(v.awards,'private') awards,coalesce(v.boards,'all') boards,
    coalesce(v.revision,0) revision,v.photo,
    coalesce((SELECT json_agg(provider ORDER BY provider) FROM local_identities WHERE owner=p.id),'[]') providers,
    (SELECT json_agg(row_to_json(s)) FROM (SELECT public_id id,expires,digest=${digest(c)} AS current
       FROM player_sessions WHERE owner=p.id AND expires>now() ORDER BY current DESC,expires DESC LIMIT 12) s) sessions,
    coalesce((SELECT json_agg(game ORDER BY game) FROM player_target_optouts WHERE owner=p.id),'[]') disabled
    FROM players p LEFT JOIN player_privacy v ON p.id=v.owner WHERE p.id=${id}`)
    return c.json({ ...data, local })
  })
  api.post('/session', async (c) => {
    const id = await owner(c),
      target = (await c.req.json())?.session
    if (!uuid(target)) throw invalid()
    const { rows } = await db.execute(
      sql`DELETE FROM player_sessions WHERE owner=${id} AND public_id=${target} AND digest<>${digest(c)} RETURNING public_id`,
    )
    if (!rows.length) throw stale()
    return c.json({ ok: true })
  })
  api.post('/binding', async (c) => {
    const id = await owner(c),
      { provider, on } = await c.req.json()
    if (provider === 'email' && on === false) throw new Problem('保留邮箱作为可用的登录方式', 409)
    if (!local || !['demo-a', 'demo-b'].includes(provider) || typeof on !== 'boolean') throw invalid()
    // Simulated provider identifiers never confer authentication privileges.
    const { rows } = on
      ? await db.execute(sql`INSERT INTO local_identities(owner,provider,subject) VALUES (${id},${provider},${id})
      ON CONFLICT DO NOTHING RETURNING provider`)
      : await db.execute(
          sql`DELETE FROM local_identities WHERE owner=${id} AND provider=${provider} RETURNING provider`,
        )
    if (!rows.length) throw stale()
    return c.json({ ok: true })
  })
  api.post('/privacy', async (c) => {
    const id = await owner(c),
      body = await c.req.json()
    const { playing, boards, awards, revision, photo } = body
    if (
      typeof playing !== 'boolean' ||
      !scopes.includes(boards) ||
      !scopes.includes(awards) ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      (photo !== null &&
        (typeof photo !== 'string' || photo.length !== 12288 || !/^[a-zA-Z0-9+/]+$/.test(photo)))
    )
      throw invalid()
    await db.transaction(async (tx) => {
      await tx.execute(sql`INSERT INTO player_privacy(owner) VALUES(${id}) ON CONFLICT DO NOTHING`)
      const { rows } =
        await tx.execute(sql`UPDATE player_privacy SET revision=revision+1,playing=${playing},boards=${boards},awards=${awards},photo=${photo}
      WHERE owner=${id} AND revision=${revision} RETURNING owner`)
      if (!rows.length) throw stale()
      if (!playing) await tx.execute(sql`DELETE FROM playing_now WHERE owner=${id}`)
    })
    return c.json({ revision: revision + 1 })
  })
  api.get('/targets', async (c) => {
    const id = await owner(c)
    const { rows } =
      await db.execute(sql`SELECT g.id,v.manifest->>'title' title FROM games g JOIN versions v ON v.snapshot=g.live
    LEFT JOIN player_target_optouts o ON o.game=g.id AND o.owner=${id}
    WHERE v.manifest->'sdk'->'boards'->0 IS NOT NULL ORDER BY o.owner NULLS LAST,g.id LIMIT 64`)
    return c.json({ games: rows })
  })
  api.post('/targets', async (c) => {
    const id = await owner(c),
      { game, disabled } = await c.req.json()
    if (!isId(game) || typeof disabled !== 'boolean') throw invalid()
    if (disabled)
      await db.execute(sql`INSERT INTO player_target_optouts(owner,game) SELECT ${id},g.id FROM games g
    JOIN versions v ON g.live=v.snapshot WHERE g.id=${game} AND v.manifest->'sdk'->'boards'->0 IS NOT NULL ON CONFLICT DO NOTHING`)
    else await db.execute(sql`DELETE FROM player_target_optouts WHERE owner=${id} AND game=${game}`)
    return c.json({ ok: true })
  })
  api.get('/deletion', async (c) => {
    const id = await owner(c)
    const {
      rows: [counts],
    } = await db.execute(sql`SELECT
    (SELECT count(*)::int FROM saves WHERE owner=${id}) saves,
    (SELECT count(*)::int FROM player_sessions WHERE owner=${id} AND expires>now()) sessions,
    (SELECT count(*)::int FROM local_identities WHERE owner=${id}) bindings,
    (SELECT count(*)::int FROM game_owners WHERE owner=${id}) games,
    (SELECT count(*)::int FROM follows WHERE owner=${id} OR target=${id}) relations,
    (SELECT count(*)::int FROM reactions WHERE owner=${id}) reactions`)
    return c.json({ preview: true, counts })
  })
  api.post('/presence', async (c) => {
    const id = await owner(c),
      { run, active } = await c.req.json()
    if (!uuid(run) || typeof active !== 'boolean') throw invalid()
    if (!active) {
      await db.execute(sql`DELETE FROM playing_now WHERE owner=${id} AND run=${run}`)
      return c.json({ active: false })
    }
    const { rows } =
      await db.execute(sql`WITH heartbeat AS (INSERT INTO playing_now(owner,run,session_id,expires)
      SELECT r.owner,r.id,s.public_id,now()+interval '55 seconds' FROM runs r
      JOIN games g ON g.id=r.game AND g.live=r.snapshot
      JOIN player_privacy p ON p.owner=r.owner AND p.playing
      JOIN player_sessions s ON s.owner=r.owner AND s.digest=${digest(c)} AND s.expires>now()
      WHERE r.owner=${id} AND r.id=${run} AND NOT r.finished AND r.started>now()-interval '1 day'
      ON CONFLICT(owner) DO UPDATE SET run=EXCLUDED.run,session_id=EXCLUDED.session_id,expires=EXCLUDED.expires
      WHERE playing_now.run<>EXCLUDED.run OR playing_now.expires<now()+interval '45 seconds'
      RETURNING owner)
      SELECT EXISTS(SELECT 1 FROM heartbeat) active,
             EXISTS(SELECT 1 FROM player_privacy WHERE owner=${id} AND playing) enabled`)
    return c.json(rows[0])
  })
  api.get('/friends', async (c) => {
    const id = await owner(c)
    const { rows } =
      await db.execute(sql`WITH recent AS (SELECT target FROM follows WHERE owner=${id} ORDER BY seq DESC LIMIT 256)
    SELECT p.id,p.name,r.game,v.manifest->>'title' title FROM recent f
    JOIN players p ON p.id=f.target JOIN player_privacy a ON a.owner=p.id AND a.playing
    JOIN playing_now n ON n.owner=p.id AND n.expires>now()
    JOIN player_sessions s ON s.owner=n.owner AND s.public_id=n.session_id AND s.expires>now()
    JOIN runs r ON n.run=r.id AND NOT r.finished JOIN games g ON r.game=g.id AND r.snapshot=g.live
    JOIN versions v ON v.snapshot=g.live
    WHERE fp_can_see(${id},p.id) AND fp_mutual(${id},p.id)
    ORDER BY n.expires DESC,p.id LIMIT 32`)
    return c.json({ friends: rows })
  })
  api.get('/view/:target', async (c) => {
    const id = await owner(c),
      target = c.req.param('target')
    if (!uuid(target)) throw invalid()
    const {
      rows: [profile],
    } = await db.execute<{
      photo: string | null
      title: string | null
      shared: boolean
      mine: CareerTotals
      other: CareerTotals
    }>(sql`
     SELECT a.photo, v.manifest->>'title' title,
       fp_award_allowed(${id},p.id) AND fp_award_allowed(p.id,${id}) shared,
       row_to_json(mine) mine,row_to_json(other) other
     FROM players p LEFT JOIN player_privacy a ON a.owner=p.id
     LEFT JOIN playing_now n ON n.owner=p.id AND n.expires>now() AND a.playing AND (p.id=${id} OR fp_mutual(${id},p.id))
     LEFT JOIN player_sessions s ON s.owner=n.owner AND s.public_id=n.session_id AND s.expires>now()
     LEFT JOIN runs r ON r.id=n.run AND NOT r.finished AND s.public_id IS NOT NULL
     LEFT JOIN games g ON g.id=r.game AND g.live=r.snapshot
     LEFT JOIN versions v ON v.snapshot=g.live
     LEFT JOIN challenge_totals mine ON mine.owner=${id}
     LEFT JOIN challenge_totals other ON other.owner=p.id
     WHERE p.id=${target} AND fp_can_see(${id},p.id)`)
    if (!profile) throw new Problem('该玩家暂不可见', 404)
    return c.json({
      photo: profile.photo,
      playing: profile.title,
      compare: profile.shared ? { mine: trophies(profile.mine), other: trophies(profile.other) } : null,
    })
  })
  return api
}
