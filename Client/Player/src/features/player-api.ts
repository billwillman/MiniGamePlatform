import { msg } from '@mini/web-shared'
import type { Identity, FeedPage } from '@mini/contracts'
import { directory, type Game } from '../feed/catalog'
import { beginSync } from '../bridge/deferred'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
export async function api<T>(
  path: string,
  body?: unknown,
  actor?: string,
  keepalive = false,
  timeout = 6000,
  cancel?: AbortSignal,
): Promise<T> {
  const headers = new Headers()
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  if (actor !== undefined) headers.set('X-Player', actor || 'guest')
  const deadline = AbortSignal.timeout(timeout)
  const result = await fetch('/api/v1/player' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
    keepalive,
    signal: cancel && AbortSignal.any ? AbortSignal.any([deadline, cancel]) : deadline,
  }).catch(() => {
    throw new ApiError(msg('连接超时，请稍后重试'), 0)
  })
  if (!result.ok) {
    const error = await result.json().catch(() => ({}))
    throw new ApiError(msg(error.error || '服务暂不可用'), result.status)
  }
  return result.json()
}
export const guest: Identity = { player: null, favorites: [] }
export const gamePath = (id: string) => '/games/' + id
export class PlayerAccount {
  identity = guest
  private init?: Promise<void>
  reasons: Record<string, string> = {}
  private order = new Map<string, number>()
  private async fetch() {
    const profile = api<Identity>('/me', undefined, undefined, false, 2500)
      .then((identity) => {
        if (import.meta.env.VITE_P50 === '1') beginSync(identity.player?.id ?? '')
        return identity
      })
      .catch(() => guest)
    try {
      const first = await api<FeedPage>(
        directory ? '/feed?limit=24&head=1' : '/feed?limit=50',
        undefined,
        undefined,
        false,
        1500,
      )
      this.reasons = first.reasons ?? {}
      if (Array.isArray(first.ids)) this.order = new Map(first.ids.map((id, i) => [id, i]))
    } catch {
      /* The public catalog remains playable if ranking is unavailable. */
    }
    this.identity = await profile
  }
  async arrange(games: Game[]) {
    this.init ??= this.fetch()
    await this.init
    const rank = (g: Game) => this.order.get(g.id) ?? Infinity
    return games.sort((a, b) => rank(a) - rank(b))
  }
  get recommended() {
    return Array.from(this.order.keys())
  }
  get actor() {
    return this.identity.player?.id ?? ''
  }
}
