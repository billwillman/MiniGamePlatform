import { isId } from '../../manifest/v1/manifest'
import { leaderboardSize, type BoardEntry } from './challenge'

export type BoardPeriod = 'all' | 'day' | 'week' | 'month'
export function isBoardPeriod(v: unknown): v is BoardPeriod {
  return v === 'all' || v === 'day' || v === 'week' || v === 'month'
}
export type PlatformRequest =
  | { kind: 'award'; award: string; eventId: string; amount: number }
  | { kind: 'score'; board: string; score: number }
  | { kind: 'level'; level: string; passed: boolean; durationMs: number; attempt?: number }
  | { kind: 'rivals'; board: string }
  | { kind: 'board'; board: string; period?: BoardPeriod; following?: boolean }
  | { kind: 'progress' }

export type LevelStats = {
  level: string
  attempts: number
  clears: number
  bestMs: number | null
  totalAttempts: number
  totalClears: number
}
export type PlatformResult =
  | { kind: 'award'; total: number; earned: boolean; added: boolean }
  | { kind: 'score'; best: number; unlocked: string[]; ruleVersion?: number }
  | { kind: 'level'; recorded: true }
  | { kind: 'rivals'; targets: number[] }
  | { kind: 'board'; entries: BoardEntry[]; best: number | null }
  | {
      kind: 'progress'
      unlocked: string[]
      levels: LevelStats[]
      totals?: { award: string; total: number }[]
      ruleVersion?: number
    }
  | { kind: 'error'; code: 'unavailable' | 'busy' | 'invalid' | 'login' | 'expired' }

export type GamepadState = {
  connected: boolean
  axes: number[]
  buttons: number[]
}

function uint(x: unknown, limit = 2147483647): x is number {
  return Number.isSafeInteger(x) && Number(x) >= 0 && Number(x) <= limit
}

export function readPlatformRequest(input: unknown): PlatformRequest | undefined {
  const r = input as PlatformRequest | undefined
  // Reconstruct the allowed fields. The game cannot choose an actor, run or release.
  if (r?.kind === 'score' && isId(r.board) && uint(r.score))
    return { kind: 'score', board: r.board, score: r.score }
  if (
    r?.kind === 'level' &&
    isId(r.level) &&
    typeof r.passed === 'boolean' &&
    uint(r.durationMs, 86400000) &&
    r.durationMs > 0 &&
    (r.attempt === undefined || (uint(r.attempt, 1000000) && r.attempt > 0))
  )
    return {
      kind: 'level',
      level: r.level,
      passed: r.passed,
      durationMs: r.durationMs,
      ...(r.attempt === undefined ? {} : { attempt: r.attempt }),
    }
  if (r?.kind === 'rivals' && isId(r.board)) return { kind: r.kind, board: r.board }
  if (r?.kind === 'award' && isId(r.award) && isId(r.eventId) && uint(r.amount, 1000) && r.amount > 0)
    return { kind: 'award', award: r.award, eventId: r.eventId, amount: r.amount }
  if (
    r?.kind === 'board' &&
    isId(r.board) &&
    (r.period === undefined || isBoardPeriod(r.period)) &&
    (r.following === undefined || typeof r.following === 'boolean')
  )
    return {
      kind: 'board',
      board: r.board,
      ...(r.period ? { period: r.period } : {}),
      ...(r.following ? { following: true } : {}),
    }
  if (r?.kind === 'progress') return { kind: 'progress' }
}

function list<T>(arr: T[], max: number, ok: (entry: T) => boolean) {
  if (!Array.isArray(arr) || arr.length > max) return false
  for (const entry of arr) if (!ok(entry)) return false
  return true
}
export function isGamepadState(input: unknown): input is GamepadState {
  const pad = input as GamepadState | undefined
  return (
    typeof pad?.connected === 'boolean' &&
    list(pad.axes, 4, (n) => Number.isFinite(n) && Math.abs(n) <= 1) &&
    list(pad.buttons, 17, (n) => Number.isFinite(n) && n >= 0 && n <= 1)
  )
}
export function isPlatformResult(input: unknown): input is PlatformResult {
  const r = input as PlatformResult | undefined
  if (
    (r?.kind === 'score' || r?.kind === 'progress') &&
    r.ruleVersion !== undefined &&
    (!Number.isSafeInteger(r.ruleVersion) || r.ruleVersion < 1)
  )
    return false
  switch (r?.kind) {
    case 'error':
      return ['unavailable', 'busy', 'invalid', 'login', 'expired'].includes(r.code)
    case 'score':
      return uint(r.best) && list(r.unlocked, 32, isId)
    case 'rivals':
      return list(r.targets, 5, (x) => uint(x))
    case 'award':
      return uint(r.total, 1000000) && typeof r.earned === 'boolean' && typeof r.added === 'boolean'
    case 'level':
      return r.recorded === true
    case 'board':
      return (
        (r.best === null || uint(r.best)) &&
        list(
          r.entries,
          leaderboardSize,
          (e) =>
            typeof e?.name === 'string' &&
            e.name.length <= 80 &&
            uint(e.score) &&
            typeof e.mine === 'boolean',
        )
      )
    case 'progress':
      return (
        list(r.unlocked, 32, isId) &&
        (r.totals === undefined ||
          list(r.totals, 32, (t) => isId(t?.award) && uint(t.total, 1000000))) &&
        list(
          r.levels,
          32,
          (l) =>
            isId(l?.level) &&
            uint(l.attempts, Number.MAX_SAFE_INTEGER) &&
            uint(l.clears, l.attempts) &&
            (l.bestMs === null || uint(l.bestMs, 86400000)) &&
            uint(l.totalAttempts, Number.MAX_SAFE_INTEGER) &&
            uint(l.totalClears, l.totalAttempts),
        )
      )
    default:
      return false
  }
}
