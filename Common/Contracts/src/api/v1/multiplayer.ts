/** Only built-in rule identifiers are accepted. Never load executable server code from ZIPs. */
export type RallyScope = { game: string; channel: 'community' | 'recommended'; snapshot: string }
export type RallyFrame = {
  code: string
  revision: number
  phase: 'waiting' | 'playing' | 'ended'
  reason: null | 'finished' | 'expired' | 'cancelled' | 'forfeit' | 'withdrawn'
  capacity: 2 | 4
  you: number
  round: number
  serverTime: number
  deadline: number
  players: Array<{ seat: number; score: number; energy: number; submitted: boolean; left: boolean }>
  last: number[]
  winners: number[]
}
export type RallyOpen =
  | { action: 'resume' | 'match' | 'create' }
  | { action: 'join' | 'watch'; code: string }
export type RallyCommand =
  | { action: 'bid'; round: number; amount: number }
  | { action: 'leave'; revision: number }
export type RallyStatus =
  | 'connecting'
  | 'lobby'
  | 'ready'
  | 'closed'
  | 'reconnecting'
  | 'login'
  | 'unavailable'
  | 'invalid'
  | 'busy'
  | 'stale'
  | 'missing'
export type RallyClientAction =
  | RallyOpen
  | RallyCommand
  | { action: 'invite'; watch: boolean }
  | { action: 'close' }
export type RallyClientEvent = { status: RallyStatus; frame?: RallyFrame; invite?: string }
