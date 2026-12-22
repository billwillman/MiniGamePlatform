import { mountLab } from './creator-lab'
import { quota } from '../modules/publishing/playtests'
import { mountStudio } from './studio'
import { sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isId, maxArchive } from '@mini/contracts'
import type { Database } from '../infrastructure/database'
import { admission } from '../infrastructure/admission'
import type { Access } from '../modules/accounts/access'
import { Channels } from '../modules/publishing/channels'
import type { OperatorAccess } from '../modules/publishing/access'
import type { Publishing } from '../modules/publishing/service'
import { Problem } from '../modules/publishing/problem'

export function createCreatorRoutes(
  db: Database,
  service: Publishing,
  access: Access,
  previews: OperatorAccess,
  origins: string[],
  invalidate: () => void,
) {
  const channels = new Channels(db, service)
  const creator = new Hono(),
    review = new Hono(),
    publicApi = new Hono()
  const limit = bodyLimit({
    maxSize: import.meta.env.VITE_P39 === '1' ? 12288 : 8192,
    onError: (c) => c.json({ error: '请求内容过大' }, 413),
  })
  const writing = admission(4)
  creator.use('*', admission(24))
  creator.use('*', async (c, next) => {
    const origin = c.req.header('origin')
    if (origin && origin !== origins[3]) throw new Problem('来源不可用', 403)
    // Authorize before buffering ZIPs or videos. Handlers still verify game ownership.
    await access.requireCreator(c)
    const clip =
      import.meta.env.VITE_P50 === '1' &&
      c.req.path.endsWith('/video') &&
      ['video/mp4', 'video/webm'].includes(c.req.header('content-type') ?? '')
    if (
      !clip &&
      c.req.method !== 'GET' &&
      c.req.header('content-type') !==
        (c.req.path.endsWith('/uploads') ? 'application/zip' : 'application/json')
    )
      throw new Problem('请检查请求格式', 400)
    await next()
  })
  creator.get('/games', async (c) =>
    c.json({
      ...(await channels.index(
        await access.requireCreator(c),
        c.req.query('after') ?? '',
        import.meta.env.VITE_P39 === '1' && c.req.query('sort') === 'rank',
      )),
      playerOrigin: origins[0],
    }),
  )
  if (import.meta.env.VITE_P39 === '1')
    creator.post('/games/:id/rank', writing, limit, async (c) => {
      const game = c.req.param('id'),
        owner = await access.requireOwner(c, game)
      const data = await c.req.json()
      if (![data?.rank, data?.previous].every((n) => Number.isInteger(n) && n >= 0 && n <= 999))
        throw new Problem('排序值应为 0 到 999 的整数', 400)
      const result = await db.execute(sql`UPDATE game_owners SET display_rank=${data.rank}
      WHERE game=${game} AND owner=${owner} AND display_rank=${data.previous} RETURNING game`)
      if (!result.rows.length) throw new Problem('排序已更新，请刷新页面', 409)
      return c.json({ ok: true })
    })
  creator.get('/games/:id', async (c) => {
    const id = c.req.param('id')
    return c.json(
      await channels.project(
        id,
        await access.requireOwner(c, id),
        Number(c.req.query('before') ?? 2147483647),
      ),
    )
  })
  creator.get('/games/:id/compare', async (c) => {
    const id = c.req.param('id')
    await access.requireOwner(c, id)
    return c.json(await channels.compare(id, c.req.query('from'), c.req.query('to')))
  })
  creator.post(
    '/uploads',
    admission(2),
    bodyLimit({
      maxSize: import.meta.env.VITE_P50 === '1' ? 2 * maxArchive : maxArchive,
      onError: (c) => c.json({ error: 'ZIP 文件太大，请检查额度' }, 413),
    }),
    async (c) => {
      const actor = await access.requireCreator(c)
      const bytes =
        import.meta.env.VITE_P50 === '1' ? (await quota(db, actor)).mib * 1048576 : maxArchive
      return c.json(await service.upload(Buffer.from(await c.req.arrayBuffer()), actor, bytes))
    },
  )
  if (import.meta.env.VITE_P50 === '1') {
    creator.get('/games/:id/:snapshot/original', admission(2), async (c) => {
      const { id, snapshot } = c.req.param()
      await access.requireOwner(c, id)
      const data = await service.original(id, snapshot)
      c.header('Cache-Control', 'private, no-store')
      c.header('Content-Type', 'application/zip')
      c.header('Content-Disposition', 'attachment; filename="' + id + '-original.zip"')
      return c.body(new Uint8Array(data))
    })
    creator.post('/games/:id/:snapshot/optimize', writing, limit, async (c) => {
      const { id, snapshot } = c.req.param(),
        owner = await access.requireOwner(c, id)
      await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(51026)`)
        const change =
          await tx.execute(sql`UPDATE engine_jobs j SET state='queued',queued=now(),tries=0,reason=null
          FROM versions src JOIN game_channels ch ON ch.game=src.game
          WHERE src.game=${id} AND NOT ch.blocked AND j.source=src.snapshot AND j.source=${snapshot} AND j.state='failed'
          AND NOT EXISTS(SELECT FROM versions v WHERE v.game=src.game AND v.number>src.number)
          AND (SELECT count(*)<128 AND count(*) FILTER(WHERE o.owner=${owner})<4
            FROM engine_jobs a JOIN versions b ON a.source=b.snapshot JOIN game_owners o ON o.game=b.game
            WHERE a.state IN ('queued','working','testing')) RETURNING j.source`)
        if (!change.rows.length) throw new Problem('请检查最新版本或稍后再试', 409)
        await tx.execute(sql`UPDATE studio_trials SET state='queued',generation=generation+1,queued=now(),
        tries=0,screenshot=null,expires=null,lease=null WHERE snapshot=${snapshot} AND state='failed'`)
      })
      return c.json({ ok: true })
    })
  }
  creator.post('/games/:id/:snapshot/preview', limit, async (c) => {
    const { id, snapshot } = c.req.param()
    if (!isId(id) || !/^[a-f0-9]{64}$/.test(snapshot)) throw new Problem('无效的版本', 400)
    await access.requireOwner(c, id)
    const { files } = await service.version(id, snapshot)
    const url = origins[2] + '/preview/' + (await previews.grant(id, snapshot)) + '/'
    return c.json({
      url,
      media: Object.keys(files)
        .filter((k) => /\.(png|jpg|jpeg|webp|mp4|webm)$/i.test(k))
        .sort(),
    })
  })
  creator.post('/games/:id/decision', writing, limit, async (c) => {
    const id = c.req.param('id')
    return c.json(await channels.change(id, await access.requireOwner(c, id), false, await c.req.json()))
  })
  review.use('*', admission(16))
  if (import.meta.env.VITE_NEXT === '1') mountStudio(db, access, creator, review)
  if (import.meta.env.VITE_P50 === '1') mountLab(db, access, origins, creator, review, publicApi)
  review.get('/:id/:snapshot', async (c) => {
    await access.requireOperator(c)
    return c.json(await channels.details(c.req.param('id'), c.req.param('snapshot')))
  })
  review.post('/:id/decision', writing, limit, async (c) => {
    const result = await channels.change(
      c.req.param('id'),
      await access.requireOperator(c),
      true,
      await c.req.json(),
    )
    invalidate()
    return c.json(result)
  })
  publicApi.use('*', admission(48))
  publicApi.get('/:channel/:id', async (c) =>
    c.json(await channels.release(c.req.param('id'), c.req.param('channel'))),
  )
  return { creator, review, publicApi, community: channels.community.bind(channels) }
}
