import { randomBytes } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { RallyScope, RallyCommand, RallyFrame } from '@mini/contracts'
import { Problem } from '../publishing/problem'
import { add, advance, bid, newState, type RallyState } from './rally-rule'

type Row = RallyScope & {
  code: string
  state: RallyState
  revision: number
  deadline: Date
  phase: RallyFrame['phase']
  now: Date
}
type Entry = { action: 'match' | 'create' | 'join'; nonce: string; code?: string }
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const randomCode = () => Array.from(randomBytes(10), (v) => alphabet[v & 31]).join('')
const missing = () => new Problem('房间或游戏版本已失效', 404)
const stale = () => new Problem('房间已更新，请同步后重试', 409)
const invalid = () => new Problem('无效的联机请求', 400)
function check(code?: string) {
  if (typeof code !== 'string' || !/^[2-9A-HJ-NP-Z]{10}$/.test(code)) throw invalid()
  return code
}
const scoped = (s: RallyScope) => [s.game, s.channel, s.snapshot]
const same = 'r.game=$1 AND r.channel=$2 AND r.snapshot=$3'
const allowed = `NOT EXISTS (SELECT FROM jsonb_array_elements(r.state->'players') p
 WHERE EXISTS (SELECT FROM blocks b WHERE
 (b.owner=$4 AND b.target=p->>'id') OR (b.target=$4 AND b.owner=p->>'id'))
 OR EXISTS(SELECT FROM player_reports WHERE target IN(p->>'id',$4) AND hidden))`
const active = `SELECT room FROM rally_seats r WHERE ${same} AND r.player=$4`
function view(row: Row, actor: string): RallyFrame {
  const { code, state, phase, revision, now, deadline } = row
  const { players, reason, round, last, winners, capacity } = state
  return {
    code,
    revision,
    phase,
    reason,
    capacity,
    round,
    last,
    winners,
    deadline: deadline.getTime(),
    serverTime: now.getTime(),
    you: players.findIndex((p) => p.id === actor) + 1,
    players: players.map(({ score, energy, bid, left }, i) => ({
      seat: i + 1,
      score,
      energy,
      submitted: !!bid && !left,
      left,
    })),
  }
}

export class Rally {
  constructor(private pool: Pool) {}
  private async run<T>(fn: (tx: PoolClient) => Promise<T>) {
    const tx = await this.pool.connect()
    try {
      await tx.query('BEGIN')
      const value = await fn(tx)
      await tx.query('COMMIT')
      return value
    } catch (err) {
      await tx.query('ROLLBACK')
      throw err
    } finally {
      tx.release()
    }
  }
  private async release(tx: PoolClient, s: RallyScope, lock = true) {
    if (
      !['recommended', 'community'].includes(s.channel) ||
      !/^[a-z0-9-]{1,64}$/.test(s.game) ||
      !/^[a-f0-9]{64}$/.test(s.snapshot)
    )
      throw missing()
    const channel =
      s.channel === 'community'
        ? 'game_channels g ON g.game=v.game AND g.community=v.snapshot AND NOT g.blocked'
        : 'games g ON g.id=v.game AND g.live=v.snapshot'
    const spec = (
      await tx.query(
        `SELECT v.manifest->'multiplayer' spec FROM versions v JOIN ${channel}
   WHERE v.game=$1 AND v.snapshot=$2 ${lock ? 'FOR SHARE OF g' : ''}`,
        [s.game, s.snapshot],
      )
    ).rows[0]?.spec
    if (spec?.template !== 'rally-v1' || (spec.seats !== 2 && spec.seats !== 4)) throw missing()
    return spec.seats as 2 | 4
  }
  private async save(tx: PoolClient, r: Row, previous: number) {
    const s = r.state
    r.phase = s.reason ? 'ended' : s.round ? 'playing' : 'waiting'
    if (s.reason) r.deadline = r.now
    else if (previous !== s.round) r.deadline = new Date(r.now.getTime() + 45000)
    r.revision++
    await tx.query('UPDATE rally_rooms SET state=$2, phase=$3, deadline=$4, revision=$5 WHERE code=$1', [
      r.code,
      s,
      r.phase,
      r.deadline,
      r.revision,
    ])
    if (s.reason) {
      if (s.round && s.reason !== 'withdrawn')
        await tx.query(
          `INSERT INTO rally_results(code,game,channel,snapshot,participants,winners,scores,reason)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(code) DO NOTHING`,
          [
            r.code,
            ...scoped(r),
            s.players.map((p) => p.id),
            s.winners,
            s.players.map((p) => p.score),
            s.reason,
          ],
        )
      await tx.query('DELETE FROM rally_seats WHERE room=$1', [r.code])
    } else {
      const left = s.players.filter((p) => p.left).map((p) => p.id)
      if (left.length)
        await tx.query('DELETE FROM rally_seats WHERE room=$1 AND player=ANY($2)', [r.code, left])
    }
  }
  private async expire(tx: PoolClient, r: Row) {
    if (r.phase === 'ended' || r.now < r.deadline) return false
    const before = r.state.round
    advance(r.state, true)
    await this.save(tx, r, before)
    return true
  }
  private async read(
    tx: PoolClient,
    s: RallyScope,
    who: string,
    code: string,
    lock: boolean,
  ): Promise<Row> {
    const row = (
      await tx.query<Row>(
        `SELECT r.*,clock_timestamp() AS now FROM rally_rooms r
    WHERE ${same} AND r.code=$5 AND (EXISTS(SELECT FROM jsonb_array_elements(r.state->'players') p WHERE p->>'id'=$4) OR (${allowed}))
    ${lock ? 'FOR UPDATE OF r' : ''}`,
        [...scoped(s), who, check(code)],
      )
    ).rows[0]
    if (!row) throw missing()
    if (!lock && row.phase !== 'ended' && row.now >= row.deadline)
      return this.read(tx, s, who, code, true)
    if (lock) await this.expire(tx, row)
    return row
  }
  async snapshot(s: RallyScope, who: string, code?: string) {
    return this.run(async (tx) => {
      await this.release(tx, s, false)
      const key = code ?? (await tx.query(active, [...scoped(s), who])).rows[0]?.room
      return key ? view(await this.read(tx, s, who, key, false), who) : null
    })
  }
  async open(s: RallyScope, who: string, input: Entry) {
    if (
      !['match', 'create', 'join'].includes(input?.action) ||
      typeof input.nonce !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(input.nonce)
    )
      throw invalid()
    const target = input.action === 'join' ? check(input.code) : null
    const intent = [...scoped(s), input.action, target].join('/')
    return this.run(async (tx) => {
      const seats = await this.release(tx, s)
      await tx.query('SELECT pg_advisory_xact_lock(25001,hashtext($1))', [who])
      const prior = (
        await tx.query('SELECT intent,room FROM rally_requests WHERE player=$1 AND nonce=$2', [
          who,
          input.nonce,
        ])
      ).rows[0]
      if (prior) {
        if (prior.intent !== intent) throw stale()
        return view(await this.read(tx, s, who, prior.room, false), who)
      }
      if ((await tx.query('SELECT FROM player_reports WHERE target=$1 AND hidden', [who])).rowCount)
        throw new Problem('账号的社交功能已受限', 403)
      const occupied = (await tx.query(active, [...scoped(s), who])).rows[0]?.room
      if (occupied) {
        if (target && target !== occupied) throw stale()
        return view(await this.read(tx, s, who, occupied, false), who)
      }
      let row: Row | undefined
      if (target) {
        row = await this.read(tx, s, who, target, true)
        if (row.phase !== 'waiting') throw stale()
      } else if (input.action === 'match') {
        // Only the same release's short matchmaking section is serialized. Bids use row locks.
        await tx.query('SELECT pg_advisory_xact_lock(25002,hashtext($1))', [scoped(s).join('/')])
        row = (
          await tx.query<Row>(
            `SELECT r.*,clock_timestamp() AS now FROM rally_rooms r
        WHERE ${same} AND quick AND phase='waiting' AND deadline>clock_timestamp() AND ${allowed}
        ORDER BY created,code LIMIT 1 FOR UPDATE OF r SKIP LOCKED`,
            [...scoped(s), who],
          )
        ).rows[0]
      }
      if (!row) {
        const state = newState(seats)
        add(state, who)
        const quick = input.action === 'match'
        row = (
          await tx.query<Row>(
            `INSERT INTO rally_rooms(game,channel,snapshot,quick,state,phase,deadline,code)
        VALUES($1,$2,$3,$4,$5,'waiting',clock_timestamp()+$6*interval '1 second',$7) RETURNING *,clock_timestamp() AS now`,
            [...scoped(s), quick, state, quick ? 90 : 300, randomCode()],
          )
        ).rows[0]
      } else {
        if (row.state.capacity !== seats || row.state.players.length >= seats) throw stale()
        add(row.state, who)
        await this.save(tx, row, 0)
      }
      await tx.query(
        'INSERT INTO rally_seats(game,channel,snapshot,player,room) VALUES($1,$2,$3,$4,$5)',
        [...scoped(s), who, row.code],
      )
      await tx.query('INSERT INTO rally_requests(player,nonce,intent,room) VALUES($1,$2,$3,$4)', [
        who,
        input.nonce,
        intent,
        row.code,
      ])
      return view(row, who)
    })
  }
  async command(s: RallyScope, who: string, code: string, body: RallyCommand) {
    return this.run(async (tx) => {
      await this.release(tx, s)
      const r = await this.read(tx, s, who, code, true)
      const state = r.state,
        before = state.round
      const player = state.players.find((p) => p.id === who)
      if (!player) throw new Problem('仅在座玩家可操作', 403)
      if (player.left) return view(r, who)
      if (state.reason) return view(r, who)
      if (body?.action === 'leave') {
        if (body.revision !== r.revision) throw stale()
        player.left = true
        advance(state)
      } else if (body?.action === 'bid') bid(state, player, body.round, body.amount)
      else throw invalid()
      await this.save(tx, r, before)
      return view(r, who)
    })
  }
  async sweep() {
    return this.run(async (tx) => {
      const expired = (
        await tx.query<Row & { available: boolean }>(`SELECT r.*,clock_timestamp() AS now,
          CASE WHEN channel='community' THEN EXISTS(SELECT FROM game_channels g WHERE g.game=r.game AND g.community=r.snapshot AND NOT g.blocked)
          ELSE EXISTS(SELECT FROM games g WHERE g.id=r.game AND g.live=r.snapshot) END AS available
          FROM rally_rooms r WHERE phase<>'ended'
        AND deadline<=now() ORDER BY deadline LIMIT 32 FOR UPDATE SKIP LOCKED`)
      ).rows
      for (const r of expired) {
        if (!r.available) {
          r.state.reason = 'withdrawn'
          await this.save(tx, r, r.state.round)
        } else await this.expire(tx, r)
      }
      await tx.query(`DELETE FROM rally_rooms WHERE code IN (SELECT code FROM rally_rooms
       WHERE phase='ended' AND deadline<now()-interval '10 minutes' LIMIT 64 FOR UPDATE SKIP LOCKED)`)
      await tx.query(`DELETE FROM rally_requests WHERE ctid IN (SELECT ctid FROM rally_requests
       WHERE created<now()-interval '1 day' LIMIT 128 FOR UPDATE SKIP LOCKED)`)
      return expired.length === 32
    })
  }
}
