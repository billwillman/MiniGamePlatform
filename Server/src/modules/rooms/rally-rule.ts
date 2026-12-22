import type { RallyFrame } from '@mini/contracts'
import { Problem } from '../publishing/problem'

export type RallyPlayer = { id: string; score: number; energy: number; bid: number; left: boolean }
export type RallyState = {
  capacity: 2 | 4
  players: RallyPlayer[]
  round: number
  last: number[]
  winners: number[]
  reason: RallyFrame['reason']
}
export function newState(capacity: 2 | 4): RallyState {
  return { capacity, players: [], round: 0, last: [], winners: [], reason: null }
}
export function add(state: RallyState, id: string) {
  state.players.push({ id, score: 0, energy: 9, bid: 0, left: false })
  if (state.players.length === state.capacity) state.round = 1
}
export function settle(s: RallyState) {
  const active = s.players.filter((p) => !p.left)
  const best = Math.max(...active.map((p) => 10 * p.score + p.energy))
  s.winners = s.players.flatMap((p, i) => (!p.left && 10 * p.score + p.energy === best ? [i + 1] : []))
  s.reason = active.length === 0 ? 'expired' : active.length === 1 ? 'forfeit' : 'finished'
}
export function advance(s: RallyState, expired = false) {
  if (!s.round) {
    s.reason = expired ? 'expired' : 'cancelled'
    return
  }
  if (expired) for (const p of s.players) if (!p.bid) p.left = true
  const active = s.players.filter((p) => !p.left)
  if (active.length <= 1) return settle(s)
  if (active.some((p) => !p.bid)) return
  const best = Math.max(...active.map((p) => p.bid))
  s.last = s.players.map((p) => (p.left ? 0 : p.bid))
  for (const p of active) {
    p.energy -= p.bid
    if (p.bid === best) p.score++
    p.bid = 0
  }
  if (s.round === 3) settle(s)
  else s.round++
}
export function bid(s: RallyState, p: RallyPlayer, round: number, amount: number) {
  if (!s.round || round !== s.round || p.bid) throw new Problem('回合已更新，请刷新', 409)
  if (!Number.isInteger(amount) || amount < 1 || amount > 5 || amount > p.energy - (3 - s.round))
    throw new Problem('请为每个剩余回合保留至少一点能量', 400)
  p.bid = amount
  advance(s)
}
