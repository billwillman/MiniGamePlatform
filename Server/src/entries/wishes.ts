import { Hono } from 'hono'
import type { WishView } from '@mini/contracts'
import { admission } from '../infrastructure/admission'
import type { Database } from '../infrastructure/database'
import type { Access } from '../modules/accounts/access'
import { Wishes } from '../modules/wishes/board'
export function wishRoutes(db: Database, access: Access) {
  const board = new Wishes(db),
    api = new Hono(),
    ops = new Hono()
  const read = admission(32),
    write = admission(20)
  if (import.meta.env.VITE_NEXT === '1') {
    api.get('/updates', read, async (c) => c.json(await board.updates(await access.requirePlayer(c))))
    api.post('/updates', write, async (c) =>
      c.json(await board.seen(await access.requirePlayer(c), (await c.req.json())?.id)),
    )
    api.get('/:id/discussion', read, async (c) =>
      c.json(await board.discussion(await access.actor(c), c.req.param('id'))),
    )
    api.post('/:id/discussion', write, async (c) =>
      c.json(await board.reply(await access.requirePlayer(c), c.req.param('id'), await c.req.json())),
    )
    ops.get('/discussion', read, async (c) => {
      await access.requireOperator(c)
      return c.json(await board.moderateDiscussion())
    })
    ops.post('/discussion/:id', write, async (c) => {
      await access.requireOperator(c)
      return c.json(await board.moderateDiscussion(c.req.param('id')))
    })
  }
  api.get('/', read, async (c) =>
    c.json(
      await board.list(
        await access.actor(c),
        (c.req.query('view') ?? 'latest') as WishView,
        c.req.query('cursor'),
      ),
    ),
  )
  api.post('/', write, async (c) =>
    c.json(await board.post(await access.requirePlayer(c), await c.req.json())),
  )
  for (const kind of ['vote', 'report'] as const)
    api.post('/:id/' + kind, write, async (c) =>
      c.json(
        await board.interact(
          await access.requirePlayer(c),
          c.req.param('id')!,
          kind,
          await c.req.json(),
        ),
      ),
    )
  ops.get('/', read, async (c) => {
    await access.requireOperator(c)
    return c.json(
      await board.list('', (c.req.query('view') ?? 'review') as WishView, c.req.query('cursor'), true),
    )
  })
  ops.post('/:id', write, async (c) =>
    c.json(await board.moderate(await access.requireOperator(c), c.req.param('id'), await c.req.json())),
  )
  return { api, ops }
}
