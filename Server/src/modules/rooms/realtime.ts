import { randomBytes, createHash } from 'node:crypto'
import type { Pool } from 'pg'
import { isId, isRealtimeRules, type RallyScope, type RealtimeRules } from '@mini/contracts'
import { Problem } from '../publishing/problem'
import { laneShard } from './realtime-rules'

export type Scope = Omit<RallyScope, 'channel'> & {
  channel: RallyScope['channel'] | 'test'
  test_hash?: string | null
}
export const keyOf = (s: Scope) => [s.game, s.channel, s.snapshot, s.test_hash ?? ''].join(':')
const extended = import.meta.env.VITE_P50 === '1'
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const practice = `FROM creator_playtests p
  JOIN game_channels c ON c.game=p.game AND NOT c.blocked
  JOIN creator_profiles a ON a.owner=p.owner AND a.status='active'
  JOIN studio_trials k ON k.snapshot=p.snapshot AND k.state='pass'`
const released = `JOIN versions v ON v.game=t.game AND v.snapshot=t.snapshot
  WHERE ((t.channel='community' AND EXISTS (
    SELECT FROM game_channels c WHERE c.game=t.game AND c.community=t.snapshot AND NOT c.blocked))
    OR (t.channel='recommended' AND v.approved AND EXISTS (
    SELECT FROM games g WHERE g.id=t.game AND g.live=t.snapshot))
    ${extended ? `OR (t.channel='test' AND EXISTS(SELECT ${practice} WHERE p.game=t.game AND p.snapshot=t.snapshot AND p.code_hash=t.test_hash AND NOT p.revoked AND p.expires>now()))` : ''})`
export type Admission = Scope & { owner: string; excluded: string[]; spec: RealtimeRules }

export async function realtimeTicket(pool: Pool, s: Scope, owner: string, token?: unknown) {
  if (
    !isId(s.game) ||
    !/^[a-f0-9]{64}$/.test(s.snapshot) ||
    (!['community', 'recommended'].includes(s.channel) &&
      !(extended && s.channel === 'test' && typeof token === 'string' && /^[a-f0-9-]{36}$/.test(token)))
  )
    throw new Problem('无效的作品版本', 400)
  const ticket = randomBytes(32).toString('hex')
  const hash = extended && s.channel === 'test' ? digest(String(token)) : null
  const issued = await pool.query<Pick<RealtimeRules, 'template'>>(
    `INSERT INTO realtime_tickets(owner,game,channel,snapshot,digest,expires${extended ? ',test_hash' : ''})
    SELECT $4,t.game,t.channel,t.snapshot,$5,now()+interval '10 seconds'${extended ? ',t.test_hash' : ''}
    FROM (VALUES ($1::text,$2::text,$3::text${extended ? ',$6::text' : ''})) t(game,channel,snapshot${extended ? ',test_hash' : ''}) ${released}
    AND v.manifest->'multiplayer'->>'template' IN ('comet-v1'${extended ? ",'drift-v1'" : ''})
    ON CONFLICT(owner) DO UPDATE SET game=excluded.game,channel=excluded.channel,
      snapshot=excluded.snapshot,digest=excluded.digest,expires=excluded.expires${extended ? ',test_hash=excluded.test_hash' : ''}
    RETURNING (SELECT manifest->'multiplayer'->>'template' FROM versions WHERE snapshot=$3) as template`,
    [s.game, s.channel, s.snapshot, owner, digest(ticket), ...(extended ? [hash] : [])],
  )
  if (!issued.rowCount) throw new Problem('联机版本已下架或不支持实时对战', 404)
  return { ticket, ...(extended ? { shard: laneShard(issued.rows[0]) } : {}) }
}

// A single-use credential is consumed before the first frame, never placed in a URL.
export async function redeem(pool: Pool, token: unknown) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return
  const {
    rows: [grant],
  } = await pool.query<Admission>(
    `
    WITH used AS (DELETE FROM realtime_tickets WHERE digest=$1 AND expires>now() RETURNING *)
    SELECT t.game,t.channel,t.snapshot,t.owner,${extended ? 't.test_hash,' : ''}v.manifest->'multiplayer' AS spec,
      ARRAY(SELECT CASE WHEN owner=t.owner THEN target ELSE owner END FROM blocks
        WHERE owner=t.owner OR target=t.owner LIMIT 1025) AS excluded
    FROM used t ${released} AND NOT EXISTS(SELECT FROM player_reports WHERE target=t.owner AND hidden)`,
    [digest(token)],
  )
  if (grant && grant.excluded.length <= 1024 && isRealtimeRules(grant.spec)) return grant
}

export async function currentReleases(pool: Pool, scopes: Scope[]) {
  const { rows } = await pool.query<{ key: string }>(
    `
    SELECT t.game||':'||t.channel||':'||t.snapshot||':'||coalesce(t.test_hash,'') AS key
    FROM jsonb_to_recordset($1::jsonb) AS t(game text,channel text,snapshot text,test_hash text) ${released}`,
    [JSON.stringify(scopes)],
  )
  return new Set(rows.map((r) => r.key))
}

export async function settleRealtime(
  pool: Pool,
  s: Scope,
  code: string,
  players: { owner: string; score: number }[],
  winners: number[],
  tick: number,
) {
  if (extended && s.channel === 'test') {
    const result = await pool.query(
      `INSERT INTO realtime_practice(code,test_hash,ticks)
    SELECT $1,p.code_hash,$2 ${practice} WHERE p.code_hash=$3 AND p.game=$4 AND p.snapshot=$5 AND NOT p.revoked AND p.expires>now()
    ON CONFLICT(code) DO NOTHING`,
      [code, tick, s.test_hash, s.game, s.snapshot],
    )
    return result.rowCount === 1
  }
  const result = await pool.query(
    `INSERT INTO realtime_results(game,channel,snapshot,code,participants,scores,winners,ticks)
    SELECT t.game,t.channel,t.snapshot,$4,$5,$6,$7,$8
    FROM (VALUES ($1::text,$2::text,$3::text,NULL::text)) t(game,channel,snapshot,test_hash) ${released}
    ON CONFLICT(code) DO NOTHING`,
    [
      s.game,
      s.channel,
      s.snapshot,
      code,
      players.map((p) => p.owner),
      players.map((p) => p.score),
      winners,
      tick,
    ],
  )
  return result.rowCount === 1
}
