import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { SocialComment, SocialInbox, SocialNotification, SocialPage } from '@mini/contracts'
import type { Database } from '../../infrastructure/database'
import { Problem } from '../publishing/problem'
import { cursor, identity, lockPair, pageSize, textInput, visible, writable } from './members'

const uuid = /^[a-f0-9-]{36}$/
function canRead(viewer: string) {
  return sql`NOT c.hidden AND ${visible(viewer, sql`c.author`)}
    AND (c.parent IS NULL OR (NOT root.hidden AND ${visible(viewer, sql`root.author`)}))`
}
export class Threads {
  constructor(private db: Database) {}
  async read(game: string, viewer: string, before?: string): Promise<SocialPage<SocialComment>> {
    if (before !== undefined && !uuid.test(before)) throw new Problem('评论分页位置无效', 400)
    const { rows } = await this.db.execute<SocialComment>(sql`
      SELECT c.id,c.body,c.created,p.name AS author,p.id AS "authorId",coalesce(pr.avatar,'') AS avatar,
        c.parent,root.body AS quote,original.name AS "to",
        exists(SELECT 1 FROM reports WHERE comment=c.id AND owner=${viewer}) AS reported
      FROM comments c JOIN players p ON p.id=c.author LEFT JOIN player_profiles pr ON pr.owner=p.id
      LEFT JOIN comments root ON root.id=c.parent LEFT JOIN players original ON original.id=root.author
      WHERE c.game=${game} AND ${canRead(viewer)}
        ${before ? sql`AND (c.created,c.id)<(SELECT created,id FROM comments WHERE id=${before} AND game=${game})` : sql``}
      ORDER BY c.created DESC,c.id DESC LIMIT ${pageSize + 1}`)
    return {
      items: rows.slice(0, pageSize),
      next: rows.length > pageSize ? rows[pageSize - 1].id : null,
    }
  }
  async post(
    game: string,
    actor: string,
    input: unknown,
    parent: unknown = null,
    request: unknown = randomUUID(),
  ) {
    const body = textInput(input, 280)
    if (
      typeof request !== 'string' ||
      !uuid.test(request) ||
      (parent !== null && (typeof parent !== 'string' || !uuid.test(parent)))
    )
      throw new Problem('请检查评论和回复编号', 400)
    return this.db.transaction(async (tx) => {
      await writable(tx, actor)
      const {
        rows: [live],
      } = await tx.execute<{ owner: string | null }>(sql`
        SELECT o.owner FROM games g LEFT JOIN game_owners o ON o.game=g.id
        WHERE g.id=${game} AND g.live IS NOT NULL FOR SHARE OF g`)
      if (!live) throw new Problem('游戏已下架', 404)
      let recipient = live.owner
      if (parent) {
        const {
          rows: [root],
        } = await tx.execute<{ author: string }>(sql`SELECT author FROM comments
          WHERE id=${parent} AND game=${game} AND NOT hidden AND parent IS NULL FOR SHARE`)
        if (!root) throw new Problem('原评论不可用', 404)
        recipient = root.author
      }
      if (recipient && recipient !== actor) {
        await lockPair(tx, actor, recipient)
        const { rows } = await tx.execute(
          sql`SELECT 1 FROM players p WHERE id=${recipient} AND ${visible(actor, sql`p.id`)}`,
        )
        if (!rows.length) throw new Problem('暂时无法与该玩家互动', 403)
      }
      const {
        rows: [added],
      } = await tx.execute<{ id: string }>(sql`
        INSERT INTO comments(id,game,author,body,parent,request) VALUES (${randomUUID()},${game},${actor},${body},${parent},${request})
        ON CONFLICT(author,request) WHERE request IS NOT NULL DO NOTHING RETURNING id`)
      if (!added) {
        const {
          rows: [prior],
        } = await tx.execute<{ id: string }>(sql`SELECT id FROM comments
          WHERE author=${actor} AND request=${request} AND game=${game} AND body=${body}
            AND parent IS NOT DISTINCT FROM ${parent}`)
        if (!prior) throw new Problem('本次请求已发布其他内容', 409)
        return prior
      }
      if (recipient && recipient !== actor)
        await tx.execute(sql`INSERT INTO social_notices(recipient,actor,kind,game,comment)
          VALUES (${recipient},${actor},${parent ? 'reply' : 'comment'},${game},${added.id})`)
      return added
    })
  }
  async like(game: string, actor: string, on: boolean) {
    await this.db.transaction(async (tx) => {
      const {
        rows: [live],
      } = await tx.execute<{ owner: string | null }>(sql`SELECT o.owner FROM games g
        LEFT JOIN game_owners o ON o.game=g.id WHERE g.id=${game} AND g.live IS NOT NULL FOR SHARE OF g`)
      if (!live) throw new Problem('游戏已下架', 404)
      const owner = live.owner
      if (owner && owner !== actor) await lockPair(tx, actor, owner)
      if (!on) {
        await tx.execute(
          sql`DELETE FROM reactions WHERE owner=${actor} AND game=${game} AND kind='like'`,
        )
        if (owner)
          await tx.execute(
            sql`DELETE FROM social_notices WHERE recipient=${owner} AND actor=${actor} AND game=${game} AND kind='like'`,
          )
        return
      }
      await writable(tx, actor)
      if (owner && owner !== actor) {
        const { rows } = await tx.execute(
          sql`SELECT 1 FROM players p WHERE id=${owner} AND ${visible(actor, sql`p.id`)}`,
        )
        if (!rows.length) throw new Problem('暂时无法与该玩家互动', 403)
      }
      const { rows } =
        await tx.execute(sql`INSERT INTO reactions(owner,game,kind) VALUES (${actor},${game},'like')
         ON CONFLICT DO NOTHING RETURNING owner`)
      if (owner && owner !== actor && rows.length)
        await tx.execute(sql`INSERT INTO social_notices(recipient,actor,kind,game)
         VALUES (${owner},${actor},'like',${game}) ON CONFLICT DO NOTHING`)
    })
  }
  async report(game: string, actor: string, id: string) {
    const { rows } = await this.db.execute(sql`
      INSERT INTO reports(comment,owner)
      SELECT c.id,${actor} FROM comments c LEFT JOIN comments root ON root.id=c.parent
      WHERE c.game=${game} AND c.id=${id} AND ${canRead(actor)}
      ON CONFLICT(comment,owner) DO UPDATE SET owner=excluded.owner RETURNING comment`)
    if (!rows.length) throw new Problem('评论已不可用', 404)
  }
  async inbox(viewer: string, before?: string, peek = false): Promise<SocialInbox> {
    const source = sql`FROM social_notices n
      LEFT JOIN games g ON g.id=n.game LEFT JOIN versions v ON v.snapshot=g.live
      LEFT JOIN comments c ON c.id=n.comment LEFT JOIN comments root ON root.id=c.parent
      JOIN players p ON p.id=n.actor LEFT JOIN player_profiles pr ON pr.owner=p.id
      WHERE n.recipient=${viewer} AND ${visible(viewer, sql`n.actor`)}
        AND (n.game IS NULL OR g.live IS NOT NULL)
        AND (n.comment IS NULL OR (${canRead(viewer)}))`
    const {
      rows: [status],
    } = await this.db.execute<{ unread: boolean }>(
      sql`SELECT exists(SELECT 1 ${source} AND n.unread) AS unread`,
    )
    if (peek) return { ...status, items: [], next: null }
    const { rows } = await this.db.execute<SocialNotification>(sql`
      SELECT n.id::text AS id,n.kind,n.created,n.game,n.unread,${identity} AS actor,v.manifest->>'title' AS title,c.body
      ${source} AND n.id<${cursor(before)}
      ORDER BY n.id DESC LIMIT ${pageSize + 1}`)
    return {
      ...status,
      items: rows.slice(0, pageSize),
      next: rows.length > pageSize ? rows[pageSize - 1].id : null,
    }
  }
  async mark(viewer: string, ids: unknown) {
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > pageSize ||
      !ids.every((id) => typeof id === 'string')
    )
      throw new Problem('通知编号无效', 400)
    await this.db.execute(sql`UPDATE social_notices SET unread=false
      WHERE recipient=${viewer} AND unread AND id IN (${sql.join(
        ids.map((id) => sql`${cursor(id)}`),
        sql`,`,
      )})`)
  }
}
