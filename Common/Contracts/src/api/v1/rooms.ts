// Built-in ruleset. Both players submit commands, only the server derives the board.
export const orbitRules = {
  id: 'orbit-four-v1',
  onlineOnly: true,
  seats: 2,
  width: 7,
  height: 6,
  connect: 4,
  turnSeconds: 45,
  queueSeconds: 90,
  friendSeconds: 300,
} as const
export type Seat = 1 | 2
export type Finish = 'four' | 'draw' | 'resign' | 'timeout' | 'cancel' | 'expired'
export type RoomStart = { game: typeof orbitRules.id; nonce: string } & (
  | { mode: 'quick' | 'friend' }
  | { mode: 'join'; code: string }
)
export type RoomCommand = { revision: number } & ({ kind: 'drop'; column: number } | { kind: 'leave' })
export type RoomState = {
  game: typeof orbitRules.id
  code: string
  mode: 'quick' | 'friend'
  revision: number
  phase: 'waiting' | 'playing' | 'ended'
  you: Seat | 0
  names: [string, string | null]
  cells: string
  last: number | null
  turn: Seat
  winner: Seat | null
  reason: Finish | null
  line: number[]
  deadline: number
  serverTime: number
}
export type RoomLobby = {
  active: string | null
  recent: string | null
  played: number
  wins: number
  draws: number
}
