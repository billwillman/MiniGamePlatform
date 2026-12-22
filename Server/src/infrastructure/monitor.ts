import type { InstanceStatus } from '@mini/contracts'
import type { Pool } from 'pg'
import type { Context, Next } from 'hono'

// Per-process counters. Never record URLs, cookies, bodies, player IDs or connection strings.
export class Monitor {
  private active = 0
  private peak = 0
  private total = 0
  private rejected = 0
  private failures = 0
  private slow = 0
  private lastAlert = 0
  private reason = ''
  private ready?: Promise<boolean>
  private draining = false
  constructor(
    private pool: Pool,
    readonly instance: string,
    private limit: number,
    private connections: number,
  ) {
    pool.on('error', () => this.alert('db-connection'))
  }
  alert(reason: string) {
    if (this.reason !== reason || Date.now() - this.lastAlert > 30000) {
      this.lastAlert = Date.now()
      this.reason = reason
      console.error(
        JSON.stringify({
          level: 'alert',
          instance: this.instance,
          reason,
          time: new Date().toISOString(),
        }),
      )
    }
  }
  drain() {
    this.draining = true
  }
  check() {
    if (this.draining) return Promise.resolve(false)
    return (this.ready ??= this.pool
      .query("SELECT 1 FROM platform_migrations WHERE name='0008-staging.sql'")
      .then(
        (result) => result.rowCount === 1,
        () => false,
      )
      .then((ok) => {
        if (!ok) this.alert('db-readiness')
        return ok && !this.draining
      })
      .finally(() => {
        this.ready = undefined
      }))
  }
  snapshot(): InstanceStatus {
    return {
      instance: this.instance,
      total: this.total,
      active: this.active,
      peak: this.peak,
      limit: this.limit,
      failures: this.failures,
      rejected: this.rejected,
      slow: this.slow,
      pool: {
        used: this.pool.totalCount - this.pool.idleCount,
        waiting: this.pool.waitingCount,
        max: this.connections,
      },
      lastAlert: this.reason
        ? { reason: this.reason, at: new Date(this.lastAlert).toISOString() }
        : null,
    }
  }
  async observe(c: Context, next: Next) {
    c.header('X-FlipPlay-Instance', this.instance)
    if (c.req.path === '/healthz') return c.json({ alive: true })
    if (c.req.path === '/readyz') {
      const ready = await this.check()
      return c.json({ ready }, ready ? 200 : 503)
    }
    this.total++
    if (this.draining || this.active >= this.limit || this.pool.waitingCount >= this.connections * 3) {
      this.rejected++
      this.alert('overload')
      c.header('Retry-After', '1')
      return c.json({ error: '服务繁忙，请稍后重试' }, 503)
    }
    const start = performance.now()
    this.peak = Math.max(this.peak, ++this.active)
    try {
      await next()
    } finally {
      this.active--
      if (c.res.status === 503 || c.res.status === 429) this.rejected++
      if (c.res.status >= 500) {
        this.failures++
        this.alert('http-' + c.res.status)
      }
      if (performance.now() - start > 1500) {
        this.slow++
        this.alert('slow-request')
      }
    }
  }
}
