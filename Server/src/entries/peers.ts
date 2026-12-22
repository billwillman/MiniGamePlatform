import { randomInt } from 'node:crypto'
import { Hono } from 'hono'
import type { Pool } from 'pg'
import type { Access } from '../modules/accounts/access'
import { Problem } from '../modules/publishing/problem'
import { admission } from '../infrastructure/admission'

type Pair = {
  code: string
  host: string
  guest: string | null
  accepted: boolean
  a: number | null
  b: number | null
  closed: boolean
  expires: Date
}
function view(r: Pair, id: string) {
  const host = r.host === id
  const own = host ? r.a : r.b,
    other = host ? r.b : r.a
  const done = own !== null && other !== null
  return {
    code: r.code,
    role: host ? 'host' : 'guest',
    joined: !!r.guest,
    accepted: r.accepted,
    closed: r.closed,
    expires: r.expires,
    own,
    other: done ? other : null,
    result: done ? (['tie', 'win', 'lose'] as const)[(own - other + 3) % 3] : null,
  }
}
const unavailable = () => new Problem('配对码无效或已过期', 404)
const permitted = `NOT EXISTS(SELECT 1 FROM blocks WHERE (owner=host AND target=guest) OR (owner=guest AND target=host))
 AND NOT EXISTS(SELECT 1 FROM player_reports WHERE hidden AND target IN (host,guest))`
export function peerRoutes(pool: Pool, access: Access) {
  const api = new Hono()
  api.use('*', admission(20))
  api.get('/alerts', async (c) => {
    const id = await access.requirePlayer(c)
    const { rows } = await pool.query(
      `SELECT enabled,(SELECT count(*)::int FROM
    (SELECT id FROM alert_outbox WHERE owner=$1 AND delivered IS NOT NULL ORDER BY id DESC LIMIT 100) recent) AS delivered FROM alert_settings WHERE owner=$1`,
      [id],
    )
    return c.json(rows[0] ?? { enabled: false, delivered: 0 })
  })
  api.post('/alerts', async (c) => {
    const id = await access.requirePlayer(c),
      enabled = (await c.req.json())?.enabled
    if (typeof enabled !== 'boolean') throw new Problem('请选择提醒偏好')
    await pool.query(
      `WITH saved AS (INSERT INTO alert_settings VALUES($1,$2) ON CONFLICT(owner) DO UPDATE SET enabled=EXCLUDED.enabled)
   DELETE FROM alert_outbox WHERE owner=$1 AND NOT $2`,
      [id, enabled],
    )
    return c.json({ enabled })
  })
  api.get('/:code', async (c) => {
    const id = await access.requirePlayer(c),
      code = c.req.param('code')
    const { rows } = await pool.query<Pair>(
      `SELECT * FROM peer_pairs WHERE code=$1 AND $2 IN(host,guest) AND expires>now() AND ${permitted}`,
      [code, id],
    )
    if (!rows[0]) throw unavailable()
    return c.json(view(rows[0], id))
  })
  api.post('/', async (c) => {
    const id = await access.requirePlayer(c)
    const body = await c.req.json(),
      op = body?.op,
      code = body?.code
    if (
      !['create', 'join', 'accept', 'move', 'leave'].includes(op) ||
      (op !== 'create' && (typeof code !== 'string' || !/^\d{9}$/.test(code)))
    )
      throw new Problem('请输入九位配对码')
    if (op === 'create' || op === 'join') {
      const { rows } = await pool.query(
        `INSERT INTO peer_limits VALUES($1,now()+interval '1 minute',1)
     ON CONFLICT(owner) DO UPDATE SET total=CASE WHEN peer_limits.until_at<=now() THEN 1 ELSE peer_limits.total+1 END,
     until_at=CASE WHEN peer_limits.until_at<=now() THEN EXCLUDED.until_at ELSE peer_limits.until_at END RETURNING total`,
        [id],
      )
      if (rows[0].total > 12) throw new Problem('请稍后再试', 429)
    }
    if (op === 'create') {
      const { rows } = await pool.query<Pair>(
        `INSERT INTO peer_pairs(host,code,expires)
     SELECT $1,$2,now()+interval '3 minutes' WHERE NOT EXISTS (SELECT 1 FROM player_reports WHERE hidden AND target=$1)
     ON CONFLICT(host) DO UPDATE SET code=EXCLUDED.code,expires=EXCLUDED.expires,guest=null,accepted=false,a=null,b=null,closed=false
     WHERE peer_pairs.closed OR peer_pairs.expires<=now() OR (peer_pairs.a IS NOT NULL AND peer_pairs.b IS NOT NULL)
     RETURNING *`,
        [id, String(randomInt(100000000, 1000000000))],
      )
      const row =
        rows[0] ??
        (
          await pool.query<Pair>(
            'SELECT * FROM peer_pairs WHERE host=$1 AND expires>now() AND NOT closed',
            [id],
          )
        ).rows[0]
      if (!row) throw unavailable()
      return c.json(view(row, id))
    }
    const db = await pool.connect()
    try {
      await db.query('BEGIN')
      const r = (
        await db.query<Pair>('SELECT * FROM peer_pairs WHERE code=$1 AND expires>now() FOR UPDATE', [
          code,
        ])
      ).rows[0]
      if (!r || r.closed) throw unavailable()
      if (op === 'join' && id !== r.host && (!r.guest || r.guest === id)) r.guest = id
      else if (id !== r.host && id !== r.guest) throw unavailable()
      else if (op === 'accept' && id === r.host && r.guest) r.accepted = true
      else if (op === 'leave') r.closed = true
      else if (
        op === 'move' &&
        r.accepted &&
        Number.isInteger(body.move) &&
        body.move >= 0 &&
        body.move <= 2
      ) {
        const key = id === r.host ? 'a' : 'b'
        if (r[key] !== null && r[key] !== body.move) throw new Problem('本局已出拳', 409)
        r[key] = body.move
      } else throw new Problem('配对状态已经变化', 409)
      await db.query('UPDATE peer_pairs SET guest=$2,accepted=$3,a=$4,b=$5,closed=$6 WHERE code=$1', [
        code,
        r.guest,
        r.accepted,
        r.a,
        r.b,
        r.closed,
      ])
      if (
        !r.closed &&
        !(await db.query(`SELECT 1 FROM peer_pairs WHERE code=$1 AND ${permitted}`, [code])).rowCount
      )
        throw unavailable()
      if (!r.closed && r.a !== null && r.b !== null)
        await db.query(
          `INSERT INTO alert_outbox(owner,kind,origin)
      SELECT owner,'duel',$3 FROM alert_settings WHERE owner IN ($1,$2) AND enabled ON CONFLICT DO NOTHING`,
          [r.host, r.guest, code + ':' + r.expires.getTime()],
        )
      await db.query('COMMIT')
      return c.json(view(r, id))
    } catch (error) {
      await db.query('ROLLBACK')
      throw error
    } finally {
      db.release()
    }
  })
  return api
}
