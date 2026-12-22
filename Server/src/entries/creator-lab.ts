import { sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { bodyLimit } from 'hono/body-limit'
import type { Context, Hono } from 'hono'
import type { Database } from '../infrastructure/database'
import { admission } from '../infrastructure/admission'
import type { Access } from '../modules/accounts/access'
import { Problem } from '../modules/publishing/problem'
import { changeTest, consent, feedback, quota, terms, testInfo } from '../modules/publishing/playtests'
import { mountInsights } from '../modules/feed/insights'

const clipFields = sql`slot,clip,status,note,mime,snapshot,octet_length(payload) AS bytes`
const small = bodyLimit({ maxSize: 3072, onError: (c) => c.json({ error: '请求过大' }, 413) })
const limit = 4 * 1024 * 1024
export function mountLab(
  db: Database,
  access: Access,
  origins: string[],
  creator: Hono,
  review: Hono,
  publicApi: Hono,
) {
  const writing = admission(4),
    video = admission(3)
  const base = '/games/:id/:snapshot'
  const target = async (c: Context) => {
    const id = c.req.param('id')!,
      snapshot = c.req.param('snapshot')!
    const owner = await access.requireOwner(c, id)
    const [version] = (
      await db.execute(
        sql`SELECT v.number,v.approved,g.live,v.manifest FROM versions v JOIN games g ON v.game=g.id WHERE v.game=${id} AND v.snapshot=${snapshot}`,
      )
    ).rows
    if (!version) throw new Problem('没有此版本', 404)
    return { id, snapshot, owner, version }
  }
  creator.get('/terms', async (c) => c.json(await quota(db, await access.requireCreator(c))))
  creator.post('/terms', writing, small, async (c) => {
    const owner = await access.requireCreator(c),
      body = await c.req.json()
    if (body?.version !== terms || body?.accepted !== true) throw new Problem('请核对说明版本', 409)
    await db.execute(
      sql`INSERT INTO studio_agreements(owner,version) VALUES(${owner},${terms}) ON CONFLICT DO NOTHING`,
    )
    return c.json(await quota(db, owner))
  })
  creator.get(base + '/lab', async (c) => {
    const { id, snapshot, owner, version } = await target(c)
    const links =
      await db.execute(sql`SELECT code_hash AS hash,expires,revoked,expires>now() AND NOT revoked AS active
    FROM creator_playtests WHERE snapshot=${snapshot} AND owner=${owner} ORDER BY created DESC LIMIT 10`)
    const notes =
      await db.execute(sql`SELECT f.note,f.created FROM creator_playtests p JOIN playtest_feedback f USING(code_hash)
    WHERE p.snapshot=${snapshot} AND p.owner=${owner} ORDER BY f.created DESC LIMIT 30`)
    const clips = await db.execute(
      sql`SELECT ${clipFields} FROM studio_video WHERE game=${id} ORDER BY slot`,
    )
    const [live] = (
      await db.execute(sql`SELECT number FROM versions WHERE snapshot=${version.live ?? null}`)
    ).rows
    return c.json({
      links: links.rows,
      notes: notes.rows,
      clips: clips.rows,
      live: live?.number ?? null,
      canRollback: !!version.approved && !!live && version.live !== snapshot,
      ...(await quota(db, owner)),
    })
  })
  creator.post(base + '/playtests', writing, small, async (c) => {
    const { id, snapshot, owner } = await target(c)
    const result = await changeTest(db, id, snapshot, owner, await c.req.json())
    return c.json({
      ...result,
      url:
        'token' in result && result.token
          ? origins[0] + '/playtest/?playtest=' + result.token
          : undefined,
    })
  })
  publicApi.get('/playtest/info/:token', async (c) => {
    const token = c.req.param('token')
    const { expires, ...version } = await testInfo(db, token)
    return c.json({
      version,
      expires,
      url: origins[2] + '/preview/test-' + token + '/',
      playerOrigin: origins[0],
    })
  })
  publicApi.post('/playtest/feedback/:token', writing, small, async (c) => {
    if (c.req.header('origin') !== origins[0] || c.req.header('content-type') !== 'application/json')
      throw new Problem('来源不可用', 403)
    await feedback(db, c.req.param('token'), await c.req.json())
    return c.json({ ok: true })
  })

  creator.post(
    base + '/video',
    video,
    bodyLimit({ maxSize: limit, onError: (c) => c.json({ error: '预告片不能超过 4 MiB' }, 413) }),
    async (c) => {
      const { id, snapshot, owner } = await target(c)
      await consent(db, owner)
      const slot = c.req.query('slot') ?? '',
        previous = c.req.query('previous') ?? ''
      const mime = c.req.header('content-type') ?? ''
      const data = Buffer.from(await c.req.arrayBuffer())
      if (
        !['tall', 'wide'].includes(slot) ||
        data.length < 32 ||
        data.length > limit ||
        !(
          (mime === 'video/mp4' && data.toString('ascii', 4, 8) === 'ftyp') ||
          (mime === 'video/webm' && data.readUInt32BE(0) === 0x1a45dfa3)
        )
      )
        throw new Problem('请选择 MP4 或 WebM 视频')
      const clip = randomUUID()
      const result = await db.transaction(async (tx) => {
        const [game] = (
          await tx.execute(sql`SELECT blocked FROM game_channels WHERE game=${id} FOR UPDATE`)
        ).rows
        if (!game || game.blocked) throw new Problem('作品已暂停', 403)
        const [old] = (
          await tx.execute(sql`SELECT clip FROM studio_video WHERE game=${id} AND slot=${slot}`)
        ).rows
        if ((old?.clip ?? '') !== previous) throw new Problem('预告片已更新，请刷新', 409)
        return tx.execute(sql`INSERT INTO studio_video(game,snapshot,slot,clip,mime,payload)
       VALUES(${id},${snapshot},${slot},${clip},${mime},decode(${data.toString('base64')},'base64'))
       ON CONFLICT(game,slot) DO UPDATE SET snapshot=EXCLUDED.snapshot,clip=EXCLUDED.clip,mime=EXCLUDED.mime,payload=EXCLUDED.payload,
       status='pending',note='',updated=now() RETURNING ${clipFields}`)
      })
      return c.json(result.rows[0])
    },
  )
  creator.post(base + '/remove-video', writing, small, async (c) => {
    const { id, snapshot } = await target(c)
    const { clip } = await c.req.json()
    if (typeof clip !== 'string' || !/^[a-f0-9-]{36}$/.test(clip)) throw new Problem('无效视频')
    const result = await db.execute(
      sql`DELETE FROM studio_video WHERE game=${id} AND snapshot=${snapshot} AND clip=${clip} RETURNING clip`,
    )
    if (!result.rows.length) throw new Problem('预告片已更新，请刷新', 409)
    return c.json({ ok: true })
  })
  review.get('/videos/:id/:snapshot', async (c) => {
    await access.requireOperator(c)
    return c.json(
      (
        await db.execute(
          sql`SELECT ${clipFields} FROM studio_video WHERE game=${c.req.param('id')} AND snapshot=${c.req.param('snapshot')}`,
        )
      ).rows,
    )
  })
  review.post('/video/:clip', writing, small, async (c) => {
    await access.requireOperator(c)
    const data = await c.req.json()
    if (
      typeof data?.accept !== 'boolean' ||
      typeof data?.note !== 'string' ||
      data.note.length > 240 ||
      (!data.accept && !data.note.trim())
    )
      throw new Problem('请填写退回原因')
    const r =
      await db.execute(sql`UPDATE studio_video SET status=${data.accept ? 'accepted' : 'returned'},note=${data.note.trim()},updated=now()
     WHERE clip=${c.req.param('clip')} AND status='pending' RETURNING clip`)
    if (!r.rows.length) throw new Problem('预告片已更新，请刷新', 409)
    return c.json({ ok: true })
  })
  const send = async (c: Context, visible: boolean) => {
    const [row] = (
      await db.execute<{ mime: string; payload: Buffer }>(sql`SELECT s.mime,s.payload FROM studio_video s
    JOIN game_channels c ON s.game=c.game WHERE s.clip=${c.req.param('clip')}
    ${visible ? sql`AND NOT c.blocked AND c.community=s.snapshot AND s.status='accepted'` : sql.empty()}`)
    ).rows
    if (!row) throw new Problem('视频不可用', 404)
    c.header('Content-Security-Policy', "default-src 'none'; sandbox")
    c.header('Content-Type', row.mime)
    return c.body(new Uint8Array(row.payload))
  }
  review.get('/video/:clip', video, async (c) => {
    await access.requireOperator(c)
    return send(c, false)
  })
  publicApi.get('/video/file/:clip', video, (c) => send(c, true))
  publicApi.get('/video/list/:id', async (c) => {
    const { rows } =
      await db.execute(sql`SELECT s.slot,s.clip FROM studio_video s JOIN game_channels c ON s.game=c.game
     WHERE NOT c.blocked AND s.snapshot=c.community AND s.status='accepted' AND s.game=${c.req.param('id')}`)
    return c.json(rows)
  })
  mountInsights(db, access, review)
}
