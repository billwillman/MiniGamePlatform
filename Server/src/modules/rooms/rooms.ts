import { randomBytes } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import {
  orbitRules as rules,
  type RoomLobby,
  type RoomState,
  type RoomStart,
  type RoomCommand,
  type Seat,
  type Finish,
} from '@mini/contracts'
import { Problem } from '../publishing/problem'
import { drop } from './orbit'

const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const newCode = () => Array.from(randomBytes(8), (v) => alphabet[v & 31]).join('')
const missing = () => new Problem('房间不存在或已关闭', 404)
const stale = () => new Problem('对局已变化，请同步后重试', 409)
const opposite = (side: Seat): Seat => (side === 1 ? 2 : 1)
export function roomCode(value: unknown) {
  if (typeof value !== 'string' || !/^[2-9A-HJ-NP-Z]{8}$/.test(value))
    throw new Problem('请输入 8 位房间码', 400)
  return value
}
type Room = {
  code: string
  mode: RoomState['mode']
  first_player: string
  second_player: string | null
  cells: string
  revision: number
  last_cell: number | null
  turn: Seat
  deadline: Date
  reason: Finish | null
  winner: Seat | null
  line: number[]
}
type View = Room & { p1: string; p2: string | null; now: Date }
const seat = (row: Room, actor: string) =>
  row.first_player === actor ? 1 : row.second_player === actor ? 2 : 0
const visible = `NOT EXISTS (SELECT FROM blocks b WHERE
 (b.owner=$1 AND b.target IN(r.first_player,r.second_player)) OR
 (b.target=$1 AND b.owner IN(r.first_player,r.second_player)))`
const candidate = `SELECT r.code FROM live_rooms r WHERE r.mode='quick' AND r.reason IS NULL AND r.second_player IS NULL
 AND deadline>clock_timestamp() AND r.first_player<>$1 AND ${visible}
 AND NOT EXISTS(SELECT FROM player_reports WHERE target=r.first_player AND hidden)
 ORDER BY r.created,r.code LIMIT 1 FOR UPDATE OF r SKIP LOCKED`

export class Rooms {
  constructor(private pool: Pool) {}
  private async transaction<T>(fn: (tx: PoolClient) => Promise<T>) {
    const tx = await this.pool.connect()
    try {
      await tx.query('BEGIN')
      const result = await fn(tx)
      await tx.query('COMMIT')
      return result
    } catch (e) {
      await tx.query('ROLLBACK')
      throw e
    } finally {
      tx.release()
    }
  }
  async lobby(actor: string): Promise<RoomLobby> {
    const result = await this.pool.query<RoomLobby>(
      `
    SELECT (SELECT room FROM room_seats WHERE player=$1) active,
    (SELECT p.code FROM room_results p JOIN live_rooms l USING(code) WHERE p.first_player=$1 OR p.second_player=$1 ORDER BY finished DESC LIMIT 1) recent,
    count(*)::int played,count(*) FILTER(WHERE winner IS NULL)::int draws,
    count(*) FILTER(WHERE (first_player=$1 AND winner=1) OR (second_player=$1 AND winner=2))::int wins
    FROM room_results WHERE first_player=$1 OR second_player=$1`,
      [actor],
    )
    return result.rows[0]
  }
  async snapshot(actor: string, code: string): Promise<RoomState> {
    roomCode(code)
    const {
      rows: [r],
    } = await this.pool.query<View>(
      `SELECT r.*,a.name p1,b.name p2,clock_timestamp() AS now
    FROM live_rooms r JOIN players a ON a.id=r.first_player LEFT JOIN players b ON b.id=r.second_player
    WHERE r.code=$2 AND ($1 IN(r.first_player,r.second_player) OR (${visible} AND NOT EXISTS(
      SELECT FROM player_reports WHERE target IN(r.first_player,r.second_player,$1) AND hidden)))`,
      [actor, code],
    )
    if (!r) throw missing()
    if (!r.reason && r.now >= r.deadline) {
      await this.transaction(async (tx) => {
        const locked = await this.lock(tx, code)
        if (!locked.reason) await this.expire(tx, locked)
      })
      return this.snapshot(actor, code)
    }
    return {
      game: rules.id,
      code,
      mode: r.mode,
      revision: r.revision,
      phase: r.reason ? 'ended' : r.second_player ? 'playing' : 'waiting',
      you: seat(r, actor),
      names: [r.p1, r.p2],
      cells: r.cells,
      last: r.last_cell,
      turn: r.turn,
      winner: r.winner,
      reason: r.reason,
      line: r.line,
      deadline: r.deadline.getTime(),
      serverTime: r.now.getTime(),
    }
  }
  private async lock(tx: PoolClient, code: string) {
    const row = (await tx.query<Room>('SELECT * FROM live_rooms WHERE code=$1 FOR UPDATE', [code]))
      .rows[0]
    if (!row) throw missing()
    return row
  }
  async start(actor: string, body: RoomStart) {
    if (
      body?.game !== rules.id ||
      !['quick', 'friend', 'join'].includes(body?.mode) ||
      typeof body?.nonce !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(body.nonce)
    )
      throw new Problem('无效的匹配请求', 400)
    const { mode, nonce } = body
    const target = body.mode === 'join' ? roomCode(body.code) : null
    const intent = mode + (target ?? '')
    const code = await this.transaction(async (tx) => {
      // Serialise only entries for this player, including two tabs on different nodes.
      await tx.query('SELECT pg_advisory_xact_lock(19001,hashtext($1))', [actor])
      const prior = (
        await tx.query('SELECT room,intent FROM room_requests WHERE player=$1 AND nonce=$2', [
          actor,
          nonce,
        ])
      ).rows[0]
      if (prior) {
        if (prior.intent !== intent) throw stale()
        return prior.room as string
      }
      if ((await tx.query('SELECT FROM player_reports WHERE target=$1 AND hidden', [actor])).rowCount)
        throw new Problem('账号的社交功能已受限', 403)
      const active = (await tx.query('SELECT room FROM room_seats WHERE player=$1', [actor])).rows[0]
      if (active) throw new Problem('你已有房间，请先返回该房间', 409)
      let selected: string | undefined
      if (target) {
        const friend = (
          await tx.query<Room>(
            `SELECT r.* FROM live_rooms r WHERE r.code=$2 AND r.mode='friend' AND ${visible}
      AND NOT EXISTS(SELECT FROM player_reports WHERE target=r.first_player AND hidden) FOR UPDATE OF r`,
            [actor, target],
          )
        ).rows[0]
        if (!friend) throw missing()
        if (friend.reason || friend.second_player || friend.first_player === actor) throw stale()
        selected = target
      } else if (mode === 'quick') {
        selected = (await tx.query(candidate, [actor])).rows[0]?.code
        if (!selected) {
          // Two simultaneous empty-queue readers must not both become stranded hosts.
          await tx.query('SELECT pg_advisory_xact_lock(19002,1)')
          selected = (await tx.query(candidate, [actor])).rows[0]?.code
        }
      }
      if (selected) {
        const update = await tx.query(
          `UPDATE live_rooms SET second_player=$2,revision=revision+1,
      deadline=clock_timestamp()+$3*interval '1 second' WHERE code=$1 AND deadline>clock_timestamp() AND reason IS NULL AND second_player IS NULL`,
          [selected, actor, rules.turnSeconds],
        )
        if (!update.rowCount) throw stale()
      } else {
        const ttl = mode === 'quick' ? rules.queueSeconds : rules.friendSeconds
        for (let i = 0; i < 4; i++) {
          const next = newCode()
          const inserted = await tx.query(
            `INSERT INTO live_rooms(code,mode,first_player,deadline)
        SELECT $1,$2,$3,clock_timestamp()+$4*interval '1 second'
        WHERE NOT EXISTS(SELECT FROM room_results WHERE code=$1) ON CONFLICT DO NOTHING`,
            [next, mode, actor, ttl],
          )
          if (inserted.rowCount) {
            selected = next
            break
          }
        }
        if (!selected) throw new Problem('请稍后重试', 503)
      }
      await tx.query('INSERT INTO room_seats(player,room) VALUES($1,$2)', [actor, selected])
      await tx.query('INSERT INTO room_requests(player,nonce,intent,room) VALUES($1,$2,$3,$4)', [
        actor,
        nonce,
        intent,
        selected,
      ])
      return selected
    })
    return this.snapshot(actor, code)
  }
  private async finish(tx: PoolClient, r: Room, reason: Finish, winner: Seat | null) {
    await tx.query(
      `UPDATE live_rooms SET revision=revision+1,reason=$2,winner=$3,deadline=clock_timestamp()+interval '10 minutes',
    cells=$4,last_cell=$5,line=$6 WHERE code=$1`,
      [r.code, reason, winner, r.cells, r.last_cell, r.line],
    )
    if (r.second_player)
      await tx.query(
        `INSERT INTO room_results(code,first_player,second_player,winner,reason)
    VALUES($1,$2,$3,$4,$5)`,
        [r.code, r.first_player, r.second_player, winner, reason],
      )
    await tx.query('DELETE FROM room_seats WHERE room=$1', [r.code])
  }
  private async expire(tx: PoolClient, r: Room) {
    if (!(await tx.query('SELECT clock_timestamp()>=$1 AS due', [r.deadline])).rows[0].due) return false
    if (r.second_player) await this.finish(tx, r, 'timeout', opposite(r.turn))
    else await this.finish(tx, r, 'expired', null)
    return true
  }
  async command(actor: string, code: string, body: RoomCommand) {
    roomCode(code)
    if (!Number.isSafeInteger(body?.revision) || !['leave', 'drop'].includes(body?.kind))
      throw new Problem('无效的操作', 400)
    await this.transaction(async (tx) => {
      const r = await this.lock(tx, code)
      const side = seat(r, actor)
      if (!side) throw new Problem('观战者无法操作', 403)
      if (r.reason || body.revision !== r.revision) throw stale()
      if (await this.expire(tx, r)) return
      if (body.kind === 'leave') {
        if (!r.second_player) return this.finish(tx, r, 'cancel', null)
        return this.finish(tx, r, 'resign', opposite(side))
      }
      if (!r.second_player || r.turn !== side) throw stale()
      const { cells, last, line } = drop(r.cells, r.turn, body.column)
      if (line.length || !cells.includes('0')) {
        r.cells = cells
        r.line = line
        r.last_cell = last
        return this.finish(tx, r, line.length ? 'four' : 'draw', line.length ? side : null)
      }
      await tx.query(
        `UPDATE live_rooms SET revision=revision+1,cells=$2,last_cell=$3,turn=$4,deadline=clock_timestamp()+$5*interval '1 second' WHERE code=$1`,
        [code, cells, last, opposite(side), rules.turnSeconds],
      )
    })
    return this.snapshot(actor, code)
  }
  async sweep() {
    return this.transaction(async (tx) => {
      const { rows } =
        await tx.query<Room>(`SELECT * FROM live_rooms WHERE reason IS NULL AND deadline<=now()
     ORDER BY deadline LIMIT 32 FOR UPDATE SKIP LOCKED`)
      for (const r of rows)
        await this.finish(
          tx,
          r,
          r.second_player ? 'timeout' : 'expired',
          r.second_player ? opposite(r.turn) : null,
        )
      await tx.query(
        `DELETE FROM live_rooms WHERE code IN (SELECT code FROM live_rooms WHERE reason IS NOT NULL AND deadline<=now() ORDER BY deadline LIMIT 128 FOR UPDATE SKIP LOCKED)`,
      )
      await tx.query(
        `DELETE FROM room_requests WHERE ctid IN (SELECT ctid FROM room_requests WHERE created<now()-interval '24 hours' ORDER BY created LIMIT 256 FOR UPDATE SKIP LOCKED)`,
      )
      return rows.length === 32
    })
  }
}
