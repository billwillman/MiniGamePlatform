import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import { Problem } from '../publishing/problem'
import { cursor, textInput, visible, writable } from './members'

type Input = Record<string, unknown>
export function nonce(v: unknown) {
  if (typeof v !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v))
    throw new Problem('请求编号无效', 400)
  return v
}
async function version(db: Database, game: string, snapshot: string, channel: string, viewer: string) {
  if (!['community', 'recommended'].includes(channel)) throw new Problem('作品频道无效', 400)
  const {
    rows: [v],
  } = await db.execute<{ author: string | null; name: string | null; followed: boolean }>(sql`
    SELECT p.id AS author,p.name,EXISTS(SELECT FROM follows WHERE owner=${viewer} AND target=p.id) AS followed
    FROM versions v JOIN games g ON g.id=v.game
    LEFT JOIN game_channels c ON c.game=g.id
    LEFT JOIN game_owners o ON o.game=g.id LEFT JOIN players p ON p.id=o.owner
    LEFT JOIN version_details d ON d.snapshot=v.snapshot
    WHERE v.game=${game} AND v.snapshot=${snapshot} AND NOT coalesce(c.blocked,false)
      AND ${channel === 'recommended' ? sql`g.live=v.snapshot AND v.approved` : sql`c.community=v.snapshot AND d.published`}
      AND (p.id IS NULL OR ${visible(viewer, sql`p.id`)})`)
  if (!v) throw new Problem('该作品版本已变更或不可见', 404)
  return v
}
async function increment(db: Database, snapshot: string, key: string, likes: number, opens: number) {
  await db.execute(sql`INSERT INTO community_counts(snapshot,shard,likes,opens)
    VALUES (${snapshot},hashtext(${key}) & 31,${likes},${opens})
    ON CONFLICT(snapshot,shard) DO UPDATE SET likes=community_counts.likes+excluded.likes,
      opens=community_counts.opens+excluded.opens`)
}
export class Works {
  constructor(private db: Database) {}
  async read(viewer: string, game: string, snapshot: string, before?: string) {
    const author = await version(this.db, game, snapshot, 'community', viewer)
    const {
      rows: [counts],
    } = await this.db.execute(sql`
      SELECT coalesce(sum(likes),0)::float8 AS likes,coalesce(sum(opens),0)::float8 AS opens,
        EXISTS(SELECT FROM community_likes WHERE snapshot=${snapshot} AND actor=${viewer}) AS liked
      FROM community_counts WHERE snapshot=${snapshot}`)
    const { rows } = await this.db.execute(sql`SELECT c.id::text AS id,p.name,c.body,c.created
      FROM community_comments c JOIN players p ON p.id=c.actor
      WHERE c.snapshot=${snapshot} AND NOT c.hidden AND c.id<${cursor(before)}
        AND ${visible(viewer, sql`p.id`)} ORDER BY c.id DESC LIMIT 21`)
    return {
      ...author,
      ...counts,
      comments: rows.slice(0, 20),
      next: rows.length > 20 ? rows[19].id : null,
    }
  }
  async write(actor: string, game: string, snapshot: string, data: Input) {
    const channel = data.channel === undefined ? 'community' : String(data.channel)
    if (data.kind !== 'open' && !actor) throw new Problem('请先登录', 401)
    if (channel !== 'community' && data.kind !== 'report') throw new Problem('作品频道无效', 400)
    await this.db.transaction(async (tx) => {
      await version(tx, game, snapshot, channel, actor)
      if (data.kind === 'open') {
        const id = nonce(data.nonce)
        const added = await tx.execute(sql`INSERT INTO community_opens(game,snapshot,actor,nonce)
          VALUES(${game},${snapshot},${actor || null},${id}) ON CONFLICT DO NOTHING RETURNING nonce`)
        if (added.rows.length) await increment(tx, snapshot, id, 0, 1)
        return
      }
      await writable(tx, actor)
      if (data.kind === 'like' && typeof data.on === 'boolean') {
        const change = await tx.execute(
          data.on
            ? sql`INSERT INTO community_likes(snapshot,actor) VALUES(${snapshot},${actor}) ON CONFLICT DO NOTHING RETURNING actor`
            : sql`DELETE FROM community_likes WHERE snapshot=${snapshot} AND actor=${actor} RETURNING actor`,
        )
        if (change.rows.length) await increment(tx, snapshot, actor, data.on ? 1 : -1, 0)
      } else if (data.kind === 'comment') {
        const token = nonce(data.nonce),
          body = textInput(data.body, 400)
        const added = await tx.execute(sql`INSERT INTO community_comments(snapshot,actor,nonce,body)
          VALUES(${snapshot},${actor},${token},${body}) ON CONFLICT DO NOTHING RETURNING id`)
        if (!added.rows.length) {
          const previous = await tx.execute(
            sql`SELECT 1 FROM community_comments WHERE snapshot=${snapshot} AND actor=${actor} AND nonce=${token} AND body=${body}`,
          )
          if (!previous.rows.length) throw new Problem('重复请求的评论内容不一致', 409)
        }
      } else if (data.kind === 'report') {
        const comment = data.comment === undefined ? null : cursor(String(data.comment))
        if (
          comment !== null &&
          (channel !== 'community' ||
            !(
              await tx.execute(sql`SELECT FROM community_comments c WHERE c.id=${comment}
             AND c.snapshot=${snapshot} AND NOT c.hidden AND ${visible(actor, sql`c.actor`)}`)
            ).rows.length)
        )
          throw new Problem('找不到该评论', 404)
        await tx.execute(sql`INSERT INTO work_reports(snapshot,channel,actor,comment,reason)
          VALUES (${snapshot},${channel},${actor},${comment},${textInput(data.reason, 240)}) ON CONFLICT DO NOTHING`)
      } else throw new Problem('无效的作品操作', 400)
    })
  }
  async offline(game: string, snapshot: string, channel: string) {
    await version(this.db, game, snapshot, channel, '')
    const {
      rows: [v],
    } = await this.db.execute(sql`SELECT manifest,files FROM versions
      WHERE snapshot=${snapshot} AND manifest->>'offline'='allow' AND NOT (manifest ? 'multiplayer') AND bytes<=8388608`)
    if (!v) throw new Problem('此版本需联网或超出单包预算', 403)
    return { ...v, expires: Date.now() + 24 * 60 * 60 * 1000 }
  }
  async reports() {
    return (
      await this.db
        .execute(sql`SELECT r.id::text AS id,v.game,v.number,r.channel,r.reason,c.body,r.created
      FROM work_reports r JOIN versions v ON v.snapshot=r.snapshot LEFT JOIN community_comments c ON c.id=r.comment
      WHERE r.decision IS NULL ORDER BY r.id LIMIT 50`)
    ).rows
  }
  async review(id: string, decision: unknown) {
    if (decision !== 'dismiss' && decision !== 'hide' && decision !== 'processed')
      throw new Problem('无效操作', 400)
    await this.db.transaction(async (tx) => {
      const {
        rows: [r],
      } = await tx.execute(sql`UPDATE work_reports SET decision=${decision},reviewed=now()
        WHERE id=${cursor(id)} AND decision IS NULL RETURNING comment`)
      if (!r) throw new Problem('举报已处理，请刷新', 409)
      if (decision === 'hide') {
        if (!r.comment) throw new Problem('作品请通过版本管理处置', 400)
        await tx.execute(sql`UPDATE community_comments SET hidden=true WHERE id=${r.comment}`)
      }
    })
  }
}
