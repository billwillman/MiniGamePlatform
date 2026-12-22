import {
  readPlatformRequest,
  type BoardPeriod,
  type PlatformRequest,
  type PlatformResult,
} from '@mini/contracts'

type ErrorResult = Extract<PlatformResult, { kind: 'error' }>
type Result<K> = Extract<PlatformResult, { kind: K }> | ErrorResult

/** Only accepted play sessions get cloud capabilities. Results never expose auth or run identifiers. */
export function createPlatform(post: (requestId: number, request: PlatformRequest) => void) {
  let next = 0,
    active = false
  const pending = new Map<
    number,
    { kind: PlatformRequest['kind']; timer: number; resolve: (result: PlatformResult) => void }
  >()
  const error = (code: ErrorResult['code']): ErrorResult => ({ kind: 'error', code })
  function settle(requestId: number, result: PlatformResult) {
    const item = pending.get(requestId)
    if (!item) return
    clearTimeout(item.timer)
    pending.delete(requestId)
    item.resolve(result.kind === 'error' || result.kind === item.kind ? result : error('invalid'))
  }
  async function call<K extends PlatformRequest['kind']>(
    input: PlatformRequest & { kind: K },
  ): Promise<Result<K>> {
    if (!active) return error('unavailable')
    const request = readPlatformRequest(input)
    if (!request) return error('invalid')
    if (pending.size >= 4) return error('busy')
    const requestId = ++next
    return new Promise<PlatformResult>((resolve) => {
      const timer = window.setTimeout(() => settle(requestId, error('unavailable')), 14000)
      pending.set(requestId, { kind: request.kind, timer, resolve })
      post(requestId, request)
    }) as Promise<Result<K>>
  }
  const client = {
    get available() {
      return active
    },
    submitScore: (board: string, score: number) => call({ kind: 'score', board, score }),
    reportLevel: (level: string, passed: boolean, durationMs: number, attempt?: number) =>
      call({ kind: 'level', level, passed, durationMs, ...(attempt === undefined ? {} : { attempt }) }),
    rivals: (board: string) => call({ kind: 'rivals', board }),
    leaderboard: (board: string, period: BoardPeriod = 'all', following = false) =>
      call({ kind: 'board', board, period, following }),
    award: (award: string, eventId: string, amount = 1) =>
      call({ kind: 'award', award, eventId, amount }),
    progress: () => call({ kind: 'progress' }),
    call,
  }
  return {
    client,
    settle,
    activate(enabled: boolean) {
      active = enabled
    },
    close() {
      active = false
      for (const id of pending.keys()) settle(id, error('expired'))
    },
  }
}
export type PlatformClient = ReturnType<typeof createPlatform>['client']
