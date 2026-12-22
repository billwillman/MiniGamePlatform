import { mountTrends, sampleSearch } from '../modules/feed/insights'
import { Works } from '../modules/social/works'
import { retention } from '../modules/feed/retention'
import { sample, overview } from '../modules/feed/device'
import { Hono, type Context } from 'hono'
import type { Database } from '../infrastructure/database'
import { admission } from '../infrastructure/admission'
import type { Access } from '../modules/accounts/access'
import { ActivityLog } from '../modules/feed/activity'
import { Problem } from '../modules/publishing/problem'
import { discover } from '../modules/social/discovery'
import { Members } from '../modules/social/members'
import { Threads } from '../modules/social/threads'

async function body(c: Context) {
  const value: unknown = await c.req.json()
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Problem('请求格式有误', 400)
  return value as Record<string, unknown>
}

// Mount below the player and operator middleware for origin, authentication
// and body limits. Give discovery its own budget so search cannot starve writes.
export function communityRoutes(db: Database, access: Access) {
  const api = new Hono(),
    ops = new Hono()
  const people = new Members(db),
    threads = new Threads(db),
    log = new ActivityLog(db)
  const browsing = admission(16),
    reads = admission(32),
    writes = admission(24)
  api.use('*', (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    const gate = c.req.method !== 'GET' ? writes : c.req.path.endsWith('/discover') ? browsing : reads
    return gate(c, next)
  })
  if (import.meta.env.VITE_P50 === '1') mountTrends(db, access, api)
  api.get('/discover', async (c) => {
    const owner = await access.actor(c),
      query = c.req.query()
    const result = await discover(db, owner, query)
    if (import.meta.env.VITE_P50 === '1') await sampleSearch(db, owner, query, result).catch(() => {})
    return c.json(result)
  })
  api.get('/players/:id', async (c) =>
    c.json(await people.profile(await access.actor(c), c.req.param('id'))),
  )
  api.get('/players/:id/:list', async (c) =>
    c.json(
      await people.people(
        await access.actor(c),
        c.req.param('id'),
        c.req.param('list'),
        c.req.query('before'),
      ),
    ),
  )
  for (const action of ['follow', 'block'] as const) {
    api.post('/players/:id/' + action, async (c) => {
      await people.relate(await access.requirePlayer(c), c.req.param('id')!, action, (await body(c)).on)
      return c.json({ ok: true })
    })
  }
  api.post('/players/:id/report', async (c) => {
    await people.report(await access.requirePlayer(c), c.req.param('id'), (await body(c)).reason)
    return c.json({ ok: true })
  })
  api.get('/games/:game/comments', async (c) => {
    const game = c.req.param('game')
    await log.live(game)
    return c.json(await threads.read(game, await access.actor(c), c.req.query('before')))
  })
  api.post('/games/:game/comments', async (c) => {
    const viewer = await access.requirePlayer(c)
    const { body: content, parent, request } = await body(c)
    return c.json(await threads.post(c.req.param('game'), viewer, content, parent, request))
  })
  api.get('/inbox', async (c) =>
    c.json(
      await threads.inbox(
        await access.requirePlayer(c),
        c.req.query('before'),
        c.req.query('peek') === '1',
      ),
    ),
  )
  api.post('/inbox/read', async (c) => {
    await threads.mark(await access.requirePlayer(c), (await body(c)).ids)
    return c.json({ ok: true })
  })
  ops.use('*', admission(8))
  if (import.meta.env.VITE_P39 === '1')
    ops.get('/retention', admission(3), async (c) => {
      const snapshot = await log.live(c.req.query('game') ?? '')
      return c.json({ snapshot, cohorts: await retention(db, snapshot) })
    })
  if (import.meta.env.VITE_NEXT === '1') {
    const works = new Works(db)
    api.get('/works/:game/:snapshot', async (c) =>
      c.json(
        await works.read(
          await access.actor(c),
          c.req.param('game'),
          c.req.param('snapshot'),
          c.req.query('before'),
        ),
      ),
    )
    api.post('/works/:game/:snapshot', async (c) => {
      const data = await body(c)
      const actor = data.kind === 'open' ? await access.actor(c) : await access.requirePlayer(c)
      await works.write(actor, c.req.param('game'), c.req.param('snapshot'), data)
      return c.json({ ok: true })
    })
    api.get('/offline/:game/:snapshot', async (c) =>
      c.json(
        await works.offline(
          c.req.param('game'),
          c.req.param('snapshot'),
          c.req.query('channel') || 'community',
        ),
      ),
    )
    api.post('/sample', async (c) => {
      await sample(db, await body(c))
      return c.json({ ok: true })
    })
    ops.get('/works', async (c) => c.json(await works.reports()))
    ops.get('/experience', async (c) => c.json(await overview(db)))
    ops.post('/works', async (c) => {
      const { id, decision } = await body(c)
      await works.review(String(id), decision)
      return c.json({ ok: true })
    })
  }
  ops.get('/reports', async (c) =>
    c.json(await people.reports(c.req.query('hidden') === '1', c.req.query('after'))),
  )
  ops.post('/reports/:id', async (c) => {
    const { hidden, restore } = await body(c)
    await people.review(c.req.param('id'), hidden, restore === true)
    return c.json({ ok: true })
  })
  return { api, ops }
}
