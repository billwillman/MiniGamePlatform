import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ClientConfig, Pool } from 'pg'
import type { Access } from '../modules/accounts/access'
import { admission } from '../infrastructure/admission'
import { RoomEvents } from '../infrastructure/room-events'
import { Rooms } from '../modules/rooms/rooms'
import { Rally } from '../modules/rooms/rally'
import { realtimeTicket } from '../modules/rooms/realtime'
import type { RallyScope } from '@mini/contracts'

export function roomRoutes(
  pool: Pool,
  config: ClientConfig,
  access: Access,
  alert: (reason: string) => void,
) {
  const rooms = new Rooms(pool)
  const events = new RoomEvents(config, () => alert('room-listener'))
  const api = new Hono()
  const reads = admission(40),
    writes = admission(24),
    connections = admission(20)
  api.use('*', bodyLimit({ maxSize: 1024, onError: (c) => c.json({ error: '请求内容过大' }, 413) }))
  const rally = import.meta.env.VITE_NEXT === '1' ? new Rally(pool) : undefined
  if (import.meta.env.VITE_P39 === '1') {
    api.post('/realtime/:channel/:game/:snapshot', connections, async (c) =>
      c.json(
        await realtimeTicket(
          pool,
          c.req.param() as RallyScope,
          await access.requirePlayer(c),
          c.req.param('channel') === 'test' ? (await c.req.json().catch(() => null))?.token : undefined,
        ),
      ),
    )
  }
  if (rally) {
    const path = '/releases/:channel/:game/:snapshot'
    const room = `${path}/:code` as const
    api.get(path, reads, async (c) =>
      c.json(await rally.snapshot(c.req.param() as RallyScope, await access.requirePlayer(c))),
    )
    api.post(path, writes, async (c) =>
      c.json(
        await rally.open(c.req.param() as RallyScope, await access.requirePlayer(c), await c.req.json()),
      ),
    )
    api.get(room, reads, async (c) =>
      c.json(
        await rally.snapshot(
          c.req.param() as RallyScope,
          await access.requirePlayer(c),
          c.req.param('code'),
        ),
      ),
    )
    api.post(room, writes, async (c) =>
      c.json(
        await rally.command(
          c.req.param() as RallyScope,
          await access.requirePlayer(c),
          c.req.param('code'),
          await c.req.json(),
        ),
      ),
    )
    api.get(`${room}/events`, connections, async (c) => {
      const code = c.req.param('code')
      await rally.snapshot(c.req.param() as RallyScope, await access.requirePlayer(c), code)
      return c.body(events.subscribe(code, c.req.raw.signal), 200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      })
    })
  }
  api.get('/', reads, async (c) => c.json(await rooms.lobby(await access.requirePlayer(c))))
  api.post('/', writes, async (c) =>
    c.json(await rooms.start(await access.requirePlayer(c), await c.req.json())),
  )
  api.get('/:code', reads, async (c) =>
    c.json(await rooms.snapshot(await access.requirePlayer(c), c.req.param('code'))),
  )
  api.post('/:code', writes, async (c) =>
    c.json(await rooms.command(await access.requirePlayer(c), c.req.param('code'), await c.req.json())),
  )
  api.get('/:code/events', connections, async (c) => {
    const state = await rooms.snapshot(await access.requirePlayer(c), c.req.param('code'))
    return c.body(events.subscribe(state.code, c.req.raw.signal), 200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    })
  })
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      // Drain bursts of expired rooms in short, independently committed batches.
      for (let batch = 0; batch < 8; batch++) if (!(await rooms.sweep())) break
      if (rally) for (let batch = 0; batch < 8; batch++) if (!(await rally.sweep())) break
    } catch {
      alert('room-sweep')
    } finally {
      busy = false
    }
  }, 2000)
  return {
    api,
    async stop() {
      clearInterval(timer)
      await events.stop()
    },
  }
}
