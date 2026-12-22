import type { MiddlewareHandler } from 'hono'

// Bound work before body parsing or a database checkout. Separate pools keep noisy
// telemetry from consuming every slot needed for login and save requests.
export function admission(capacity: number): MiddlewareHandler {
  let active = 0
  return async (c, next) => {
    if (active >= capacity) {
      c.header('Retry-After', '1')
      return c.json({ error: '服务繁忙，请稍后再试' }, 503)
    }
    active++
    try {
      await next()
    } finally {
      active--
    }
  }
}
