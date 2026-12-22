import { randomBytes, randomInt } from 'node:crypto'
import type { Pool } from 'pg'
import type { WebSocket } from 'ws'
import {
  validLane,
  validRealtimeCode,
  type RealtimeCommand,
  type RealtimeFrame,
  type RealtimeOpen,
  type RealtimeRules,
} from '@mini/contracts'
import { templates } from './realtime-rules'
import { currentReleases, settleRealtime, keyOf, type Scope, type Admission } from './realtime'

type Player = {
  owner: string
  lane: number
  score: number
  socket?: WebSocket
  left: boolean
  seq: number
  next?: number
}
type Room = {
  code: string
  key: string
  scope: Scope
  template: RealtimeRules['template']
  recoverUntil?: number
  seats: number
  hz: number
  quick: boolean
  phase: RealtimeFrame['phase']
  tick: number
  target: number
  start: number
  players: Player[]
  watchers: Set<WebSocket>
  winners: number[]
}
export type Checkpoint = Omit<Room, 'watchers' | 'players' | 'start' | 'recoverUntil'> & {
  saved: number
  age: number
  players: Omit<Player, 'socket' | 'next'>[]
}
type RecordRoom = (code: string, room?: Checkpoint) => void
function send(ws: WebSocket, data: object) {
  if (ws.readyState !== ws.OPEN) return
  if (ws.bufferedAmount > 65536) return ws.terminate()
  if (ws.bufferedAmount < 16384) ws.send(JSON.stringify(data))
}

export class Comet {
  private rooms = new Map<string, Room>()
  private active = new Map<string, Room>()
  private auditing = false
  constructor(
    private pool: Pool,
    private save?: RecordRoom,
  ) {}
  private retain(r: Room) {
    if (!this.save || r.phase === 'ended') return
    const { start, watchers, players, recoverUntil, ...rest } = r
    this.save(r.code, {
      ...rest,
      saved: Date.now(),
      age: performance.now() - start,
      players: players.map(({ owner, lane, score, left, seq }) => ({ owner, lane, score, left, seq })),
    })
  }
  async restore(records: Checkpoint[]) {
    if (!records.length) return
    const live = await currentReleases(
      this.pool,
      records.map((x) => x.scope),
    )
    const finished = await this.pool.query<{ code: string }>(
      'SELECT code FROM realtime_results WHERE code=ANY($1) UNION ALL SELECT code FROM realtime_practice WHERE code=ANY($1)',
      [records.map((x) => x.code)],
    )
    for (const { age, saved, ...data } of records) {
      const delay = Date.now() - saved
      if (
        !live.has(data.key) ||
        (data.phase === 'playing' ? delay > 12000 : age + delay > 90000) ||
        finished.rows.some((x) => x.code === data.code)
      ) {
        this.save?.(data.code)
        continue
      }
      const now = performance.now()
      const room: Room = {
        ...data,
        watchers: new Set(),
        start: now - age - delay,
        ...(data.phase === 'playing' ? { recoverUntil: now + 4500 } : {}),
      }
      this.rooms.set(room.code, room)
      for (const p of room.players) if (!p.left) this.active.set(room.key + ':' + p.owner, room)
    }
  }
  enter(ws: WebSocket, grant: Admission, input: RealtimeOpen) {
    const { owner, spec, game, channel, snapshot } = grant
    const key = keyOf(grant)
    const seatKey = key + ':' + owner
    const allow = (r: Room) => r.key === key && !r.players.some((p) => grant.excluded.includes(p.owner))
    let room = this.active.get(seatKey)
    const watch = input?.action === 'watch'
    if (watch || input?.action === 'join') {
      if (!validRealtimeCode(input.code)) return ws.close(4400)
      const target = this.rooms.get(input.code)
      if (!target || !allow(target) || (!watch && room && room !== target)) return ws.close(4404)
      room = target
    } else if (input?.action === 'resume') {
      if (!room) {
        send(ws, { status: 'lobby' })
        ws.close(1000)
        return
      }
    } else if (input?.action === 'match' || input?.action === 'create') {
      if (!room && input.action === 'match')
        room = [...this.rooms.values()].find((r) => r.quick && r.phase === 'waiting' && allow(r))
      if (!room) {
        if (this.rooms.size >= 256) return ws.close(4429)
        const code = randomBytes(6).toString('hex').toUpperCase()
        room = {
          code,
          key,
          scope: { game, channel, snapshot, test_hash: grant.test_hash },
          template: spec.template,
          hz: spec.hz,
          seats: spec.seats,
          quick: input.action === 'match',
          phase: 'waiting',
          tick: 0,
          target: randomInt(5),
          start: performance.now(),
          players: [],
          watchers: new Set(),
          winners: [],
        }
        this.rooms.set(room.code, room)
      }
    } else return ws.close(4400)
    if (room.phase === 'ended' || !allow(room)) return ws.close(4404)
    const r = room
    if (watch) {
      if (r.watchers.size >= 32) return ws.close(4429)
      r.watchers.add(ws)
      ws.once('close', () => r.watchers.delete(ws))
      this.broadcast(r)
      return () => ws.close(4403)
    }
    let player = r.players.find((p) => p.owner === owner)
    if (!player) {
      if (r.phase !== 'waiting' || r.players.length >= r.seats) return ws.close(4404)
      player = { owner, lane: 2, score: 0, left: false, seq: 0 }
      r.players.push(player)
    }
    if (player.left) return ws.close(4404)
    const me = player
    me.socket?.close(4409)
    me.socket = ws
    me.seq = 0
    me.next = undefined
    this.active.set(seatKey, r)
    const start = () => {
      if (r.phase === 'waiting' && r.players.length >= 2 && r.players.every((p) => p.socket)) {
        r.phase = 'playing'
        r.start = performance.now()
      }
    }
    if (r.players.length === r.seats) start()
    this.retain(r)
    this.broadcast(r)
    ws.once('close', () => {
      if (me.socket === ws) {
        me.socket = undefined
        me.next = undefined
        if (r.phase === 'waiting') this.broadcast(r)
      }
    })
    return (command: RealtimeCommand) => {
      if (me.socket !== ws || r.phase === 'ended') return
      if (command?.action === 'leave') {
        me.left = true
        this.active.delete(seatKey)
        if (r.phase === 'waiting') r.players.splice(r.players.indexOf(me), 1)
        me.socket = undefined
        ws.close(1000)
        if (!r.players.length) this.drop(r)
        else {
          this.retain(r)
          this.broadcast(r)
        }
      } else if (
        command?.action === 'start' &&
        r.phase === 'waiting' &&
        r.players[0] === me &&
        r.players.length >= 2
      ) {
        start()
        if (r.players.every((p) => p.socket)) {
          this.retain(r)
          this.broadcast(r)
        }
      } else if (
        command?.action === 'move' &&
        r.phase === 'playing' &&
        Number.isSafeInteger(command.seq) &&
        command.seq > me.seq &&
        validLane(command.lane)
      ) {
        me.seq = command.seq
        me.next = command.lane
      }
    }
  }
  private broadcast(r: Room) {
    const state: RealtimeFrame = {
      code: r.code,
      phase: r.phase,
      template: r.template,
      seats: r.seats,
      hz: r.hz,
      tick: r.tick,
      target: r.target,
      you: 0,
      winners: r.winners,
      timeLeft: 20 - Math.floor(r.tick / r.hz),
      players: r.players.map((p, i) => ({
        seat: i + 1,
        lane: p.lane,
        score: p.score,
        online: !!p.socket,
      })),
    }
    for (const ws of r.watchers) send(ws, { status: 'ready', frame: state })
    r.players.forEach((p, i) => {
      if (p.socket) send(p.socket, { status: 'ready', frame: { ...state, you: i + 1 } })
    })
  }
  private drop(r: Room, code = 4404) {
    this.rooms.delete(r.code)
    this.save?.(r.code)
    for (const p of r.players) {
      const key = r.key + ':' + p.owner
      if (this.active.get(key) === r) this.active.delete(key)
      p.socket?.close(code)
    }
    for (const ws of r.watchers) ws.close(code)
  }
  private async finish(r: Room) {
    r.phase = 'ended'
    const max = Math.max(...r.players.filter((p) => !p.left).map((p) => p.score))
    r.winners = r.players.flatMap((p, i) => (!p.left && p.score === max ? [i + 1] : []))
    try {
      if (await settleRealtime(this.pool, r.scope, r.code, r.players, r.winners, r.tick)) {
        this.broadcast(r)
        return this.drop(r, 1000)
      }
    } catch {
      this.drop(r, 1011)
      return
    }
    this.drop(r)
  }
  step(now: number) {
    for (const r of this.rooms.values()) {
      if (r.phase === 'waiting' && now - r.start > 90000) this.drop(r)
      if (r.phase !== 'playing') continue
      if (r.recoverUntil !== undefined) {
        if (now < r.recoverUntil && !r.players.every((p) => p.left || p.socket)) continue
        r.start = now - (r.tick * 1000) / r.hz
        r.recoverUntil = undefined
      }
      const due = Math.min(20 * r.hz, Math.floor(((now - r.start) * r.hz) / 1000))
      if (due <= r.tick) continue
      // Never replay stale movements or send a burst of missed frames after a stall.
      if (due - r.tick > r.hz + 1) {
        this.drop(r, 1013)
        continue
      }
      while (r.tick < due) {
        r.tick++
        for (const p of r.players) {
          if (p.next !== undefined) {
            p.lane = p.next
            p.next = undefined
          }
          if (p.socket && r.tick % r.hz === 0) p.score += templates[r.template](p.lane, r.target)
        }
        if (r.tick % r.hz === 0) r.target = (r.target + randomInt(1, 5)) % 5
        if (r.tick < 20 * r.hz && (r.tick % r.hz === 0 || r.tick % Math.ceil(r.hz / 4) === 0))
          this.retain(r)
      }
      if (r.tick === 20 * r.hz) void this.finish(r)
      else this.broadcast(r)
    }
  }
  async audit() {
    if (this.auditing) return
    this.auditing = true
    const scopes = new Map([...this.rooms.values()].map((r) => [r.key, r.scope]))
    try {
      await this.pool.query(
        'DELETE FROM realtime_tickets WHERE owner IN (SELECT owner FROM realtime_tickets WHERE expires<=now() LIMIT 256) AND expires<=now()',
      )
      if (!scopes.size) return
      const live = await currentReleases(this.pool, [...scopes.values()])
      for (const r of this.rooms.values()) if (scopes.has(r.key) && !live.has(r.key)) this.drop(r)
    } catch {
      for (const r of this.rooms.values()) this.drop(r, 1011)
    } finally {
      this.auditing = false
    }
  }
}
