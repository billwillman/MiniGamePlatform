import { Hono } from 'hono'
import { sql } from 'drizzle-orm'
import { avatarIds, type UserProfile, type CreatorRequest } from '@mini/contracts'
import type { Database } from '../infrastructure/database'
import type { Access } from '../modules/accounts/access'
import { checkPlayerName } from '../modules/accounts/reserved-name'
import { Problem } from '../modules/publishing/problem'

function field(value: unknown, min: number, max: number) {
  const s = typeof value === 'string' ? value.trim().replace(/\r?\n/g, ' ') : ''
  if (typeof value !== 'string' || s.length < min || s.length > max || /[\x00-\x1f\x7f]/.test(s))
    throw new Problem('请检查填写内容和长度', 400)
  return s
}
export function profileRoutes(db: Database, access: Access) {
  const api = new Hono(),
    ops = new Hono()
  async function profile(id: string) {
    const { rows } = await db.execute<UserProfile>(sql`
    SELECT p.id,p.name,coalesce(f.bio,'') bio,coalesce(f.avatar,'') avatar,coalesce(cp.status,'none') creator
    FROM players p LEFT JOIN player_profiles f ON f.owner=p.id LEFT JOIN creator_profiles cp ON cp.owner=p.id WHERE p.id=${id}`)
    return rows[0]
  }
  api.get('/profile', async (c) => c.json(await profile(await access.requirePlayer(c))))
  api.post('/profile', async (c) => {
    const id = await access.requirePlayer(c),
      body = await c.req.json()
    const name = field(body?.name, 2, 20),
      bio = field(body?.bio, 0, 160),
      avatar = field(body?.avatar, 0, 10)
    if (import.meta.env.VITE_IP_STAGING === '1') checkPlayerName(name)
    if (!avatarIds.includes(avatar)) throw new Problem('请选择内置头像', 400)
    await db.transaction(async (tx) => {
      await tx.execute(sql`UPDATE players SET name=${name} WHERE id=${id}`)
      await tx.execute(sql`INSERT INTO player_profiles(owner,bio,avatar) VALUES (${id},${bio},${avatar})
      ON CONFLICT(owner) DO UPDATE SET bio=excluded.bio,avatar=excluded.avatar`)
    })
    return c.json(await profile(id))
  })
  api.post('/creator/apply', async (c) => {
    const id = await access.requirePlayer(c),
      reason = field((await c.req.json())?.reason, 2, 240)
    const { rows } = await db.execute(sql`WITH changed AS (
      INSERT INTO creator_profiles(owner,status,reason) VALUES(${id},'pending',${reason})
      ON CONFLICT(owner) DO UPDATE SET status='pending',reason=excluded.reason,updated=now(),revision=creator_profiles.revision+1
        WHERE creator_profiles.status='rejected'
      RETURNING owner,revision,status)
      INSERT INTO creator_audit(owner,revision,status,actor) SELECT owner,revision,status,owner FROM changed RETURNING revision`)
    if (!rows.length) throw new Problem('申请状态已变更，请刷新', 409)
    return c.json(await profile(id))
  })
  ops.get('/creators', async (c) => {
    await access.requireOperator(c)
    const status = c.req.query('status') ?? 'pending'
    if (!['pending', 'active', 'suspended', 'rejected'].includes(status))
      throw new Problem('未知状态', 400)
    const offset = Number(c.req.query('offset') ?? 0)
    if (!Number.isInteger(offset) || offset < 0 || offset > 100000) throw new Problem('无效页码', 400)
    const { rows } =
      await db.execute<CreatorRequest>(sql`SELECT c.owner id,p.name,c.status,c.revision,c.reason FROM creator_profiles c
      JOIN players p ON p.id=c.owner WHERE c.status=${status} ORDER BY c.updated,c.owner LIMIT 31 OFFSET ${offset}`)
    return c.json({ items: rows.slice(0, 30), more: rows.length > 30 })
  })
  ops.post('/creators/:id', async (c) => {
    const operator = await access.requireOperator(c)
    const id = c.req.param('id'),
      body = await c.req.json(),
      status = body?.status,
      rev = body?.revision
    if (!['active', 'suspended', 'rejected'].includes(status) || !Number.isSafeInteger(rev))
      throw new Problem('无效审批', 400)
    return db.transaction(async (tx) => {
      const { rows } = await tx.execute(sql`WITH changed AS (
    UPDATE creator_profiles SET status=${status},updated=now(),revision=revision+1
      WHERE owner=${id} AND revision=${rev} AND ((status='pending' AND ${status} IN ('active','rejected'))
      OR (status='active' AND ${status}='suspended') OR (status='suspended' AND ${status}='active'))
      RETURNING owner,status,revision)
      INSERT INTO creator_audit(owner,status,revision,actor) SELECT owner,status,revision,${operator} FROM changed RETURNING status,revision`)
      if (!rows.length) throw new Problem('申请已处理或审批无效，请刷新', 409)
      // A separate statement sees grants committed while the status update waited for a login.
      if (status === 'suspended')
        await tx.execute(sql`DELETE FROM player_sessions WHERE owner=${id} AND digest LIKE 'creator:%'`)
      return c.json(rows[0])
    })
  })
  return { api, ops }
}
