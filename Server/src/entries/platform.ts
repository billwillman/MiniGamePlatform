import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { admission } from '../infrastructure/admission'
import type { Database } from '../infrastructure/database'
import type { Access } from '../modules/accounts/access'
import { Platform } from '../modules/platform/platform'
import { Problem } from '../modules/publishing/problem'

// Mounted under /api/v1/player after the player origin and Content-Type checks.
export function platformRoutes(db: Database, access: Access) {
  const app = new Hono()
  const platform = new Platform(db)
  const reads = admission(24),
    writes = admission(16)
  app.use('*', (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    return (c.req.method === 'GET' ? reads : writes)(c, next)
  })
  app.use('*', bodyLimit({ maxSize: 2048, onError: (c) => c.json({ error: '上报超过 2 KiB' }, 413) }))
  app.get('/:game', async (c) =>
    c.json(
      await platform.read(
        c.req.param('game'),
        c.req.query('snapshot'),
        await access.actor(c),
        c.req.query('board'),
        c.req.query('rivals') === '1',
        c.req.query('period'),
        c.req.query('following') === '1',
      ),
    ),
  )
  app.post('/:game', async (c) => {
    const owner = await access.requirePlayer(c)
    const body = await c.req.json().catch(() => {
      throw new Problem('无效的 JSON', 400)
    })
    return c.json(await platform.write(c.req.param('game'), owner, body))
  })
  return app
}
