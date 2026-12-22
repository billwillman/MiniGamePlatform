import {
  validDuration,
  validContext,
  type GameContext,
  isPreference,
  isRenderer,
  type Preference,
  type Renderer,
} from '../../manifest/v1/manifest'
export type RenderReason = 'initial' | 'fallback' | 'lost' | 'timeout'
import { validData } from '../../api/v1/player'
import {
  isGamepadState,
  isPlatformResult,
  readPlatformRequest,
  type GamepadState,
  type PlatformRequest,
  type PlatformResult,
} from '../../api/v1/platform'
export type RunMode = 'demo' | 'play' | 'pause'
export type Point = { x: number; y: number }
export type HostCommand =
  | {
      type: 'run'
      context?: GameContext
      mode: RunMode
      muted: boolean
      fresh: boolean
      renderer?: Preference
      visibleBottom?: number
      tap?: Point
      attempt?: string
      restore?: string
      challengeMs?: number
      measure?: boolean
      sdk?: 2
    }
  | { type: 'gamepad'; attempt: string; state: GamepadState }
  | { type: 'platform'; attempt: string; requestId: number; result: PlatformResult }
  | { type: 'input'; phase: 'down' | 'move' | 'up'; point: Point }
  | { type: 'dispose' }
export type GameEvent =
  | { type: 'viewport'; width: number; height: number }
  | { type: 'renderer'; active: Renderer; reason: RenderReason }
  | { type: 'ready'; progress?: boolean; challenge?: boolean; sdk?: 2 }
  | { type: 'platform'; attempt: string; requestId: number; request: PlatformRequest }
  | { type: 'challenge'; attempt: string; score: number; remainingMs: number }
  | { type: 'checkpoint'; attempt: string; score: number; data: string; finished: boolean }
  | { type: 'frames'; intervals: number[] }
  | { type: 'tone'; note: number }
  | { type: 'state'; mode: RunMode; score: number }
  | { type: 'error'; code: 'graphics' | 'runtime' }
export type Hello = { type: 'connect'; version: 1; session: string }
export type Envelope<T> = { version: 1; session: string; body: T }
type Dict = Record<string, unknown>
const record = (value: unknown): value is Dict =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const isMode = (value: unknown) => value === 'demo' || value === 'play' || value === 'pause'
const unit = (value: unknown) => typeof value === 'number' && value >= 0 && value <= 1
const isAttempt = (v: unknown): v is string => typeof v === 'string' && v.length === 36
const isRequestId = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0

export function isHello(value: unknown): value is Hello {
  return (
    record(value) &&
    value.version === 1 &&
    value.type === 'connect' &&
    typeof value.session === 'string' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value.session)
  )
}
function unpack(value: unknown, session: string) {
  if (!record(value) || value.version !== 1 || value.session !== session || !record(value.body)) return
  return value.body
}
export function readCommand(value: unknown, session: string): HostCommand | undefined {
  const b = unpack(value, session)
  if (!b) return
  if (b.type === 'dispose') return { type: 'dispose' }
  if (b.type === 'gamepad' && isAttempt(b.attempt) && isGamepadState(b.state))
    return { type: 'gamepad', attempt: b.attempt, state: b.state }
  if (
    b.type === 'platform' &&
    isAttempt(b.attempt) &&
    isRequestId(b.requestId) &&
    isPlatformResult(b.result)
  )
    return { type: 'platform', attempt: b.attempt, requestId: b.requestId, result: b.result }
  if (
    b.type === 'input' &&
    typeof b.phase === 'string' &&
    ['down', 'move', 'up'].includes(b.phase) &&
    record(b.point) &&
    unit(b.point.x) &&
    unit(b.point.y)
  )
    return b as HostCommand
  if (
    b.type !== 'run' ||
    !isMode(b.mode) ||
    typeof b.muted !== 'boolean' ||
    typeof b.fresh !== 'boolean'
  )
    return
  if (b.context !== undefined && !validContext(b.context)) return
  if (b.measure !== undefined && typeof b.measure !== 'boolean') return
  if (b.sdk !== undefined && b.sdk !== 2) return
  if (b.renderer !== undefined && !isPreference(b.renderer)) return
  if (b.visibleBottom !== undefined && !unit(b.visibleBottom)) return
  if (b.tap !== undefined && (!record(b.tap) || !unit(b.tap.x) || !unit(b.tap.y))) return
  if (
    b.attempt !== undefined &&
    (b.mode !== 'play' || typeof b.attempt !== 'string' || b.attempt.length !== 36)
  )
    return
  if (
    b.challengeMs !== undefined &&
    (!validDuration(b.challengeMs) || !b.fresh || !b.attempt || b.restore !== undefined)
  )
    return
  if (b.restore !== undefined && (!b.attempt || !validData(b.restore))) return
  return b as HostCommand
}
export function readGameEvent(value: unknown, session: string): GameEvent | undefined {
  const b = unpack(value, session)
  if (!b) return
  if (
    b.type === 'viewport' &&
    typeof b.width === 'number' &&
    typeof b.height === 'number' &&
    Number.isInteger(b.width) &&
    Number.isInteger(b.height) &&
    b.width > 0 &&
    b.height > 0 &&
    b.width <= 32768 &&
    b.height <= 32768
  )
    return { type: 'viewport', width: b.width, height: b.height }
  if (
    b.type === 'renderer' &&
    isRenderer(b.active) &&
    (b.reason === 'initial' || b.reason === 'fallback' || b.reason === 'lost' || b.reason === 'timeout')
  )
    return { type: 'renderer', active: b.active, reason: b.reason }
  if (b.type === 'ready')
    return {
      type: 'ready',
      ...(b.progress === true ? { progress: true } : {}),
      ...(b.challenge === true ? { challenge: true } : {}),
      ...(b.sdk === 2 ? { sdk: 2 as const } : {}),
    }
  if (b.type === 'platform' && isAttempt(b.attempt) && isRequestId(b.requestId)) {
    const request = readPlatformRequest(b.request)
    if (request) return { type: 'platform', attempt: b.attempt, requestId: b.requestId, request }
  }
  if (
    b.type === 'challenge' &&
    typeof b.attempt === 'string' &&
    b.attempt.length === 36 &&
    Number.isInteger(b.remainingMs) &&
    Number(b.remainingMs) >= 0 &&
    Number(b.remainingMs) <= 180000 &&
    Number.isInteger(b.score) &&
    Number(b.score) >= 0 &&
    Number(b.score) <= 2147483647
  )
    return b as GameEvent
  if (
    b.type === 'checkpoint' &&
    typeof b.attempt === 'string' &&
    b.attempt.length === 36 &&
    validData(b.data) &&
    typeof b.finished === 'boolean' &&
    Number.isSafeInteger(b.score) &&
    Number(b.score) >= 0 &&
    Number(b.score) <= 2147483647
  )
    return {
      type: 'checkpoint',
      attempt: b.attempt,
      data: b.data,
      score: Number(b.score),
      finished: b.finished,
    }
  if (
    b.type === 'frames' &&
    Array.isArray(b.intervals) &&
    b.intervals.length > 0 &&
    b.intervals.length <= 240
  ) {
    // Bound both the work and the output. Reject sparse arrays and non-finite intervals.
    const intervals: number[] = []
    for (const dt of b.intervals) {
      if (typeof dt !== 'number' || !(dt > 0 && dt <= 60000)) return
      intervals.push(dt)
    }
    return { type: 'frames', intervals }
  }
  if (b.type === 'tone' && Number.isInteger(b.note) && Number(b.note) >= 36 && Number(b.note) <= 90)
    return b as GameEvent
  if (b.type === 'error' && (b.code === 'graphics' || b.code === 'runtime'))
    return { type: 'error', code: b.code }
  if (b.type === 'state' && isMode(b.mode) && Number.isSafeInteger(b.score) && Number(b.score) >= 0)
    return b as GameEvent
}
