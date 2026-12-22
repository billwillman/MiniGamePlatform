import type { RealtimeRules } from '../../manifest/v1/manifest'

export type RealtimeOpen =
  | { action: 'match' | 'create' | 'resume' }
  | { action: 'join' | 'watch'; code: string }
export type RealtimeFrame = RealtimeRules & {
  phase: 'waiting' | 'playing' | 'ended'
  code: string
  tick: number
  timeLeft: number
  you: number
  target: number
  players: { seat: number; score: number; lane: number; online: boolean }[]
  winners: number[]
}
export type RealtimeMove = { action: 'move'; seq: number; lane: number }
export type RealtimeCommand = RealtimeMove | { action: 'start' | 'leave' }
export type RealtimeStatus =
  | 'connecting'
  | 'ready'
  | 'reconnecting'
  | 'login'
  | 'closed'
  | 'missing'
  | 'busy'
  | 'lobby'
  | 'unavailable'
  | 'invalid'
export function validRealtimeCode(code: unknown): code is string {
  return typeof code === 'string' && /^[A-F0-9]{12}$/.test(code)
}
export function validLane(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 4
}
