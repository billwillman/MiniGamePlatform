import { sql } from 'drizzle-orm'
import {
  wishActions,
  type Wish,
  type WishAction,
  type WishPage,
  type WishState,
  type WishView,
} from '@mini/contracts'
import type { Database } from '../../infrastructure/database'
import { Problem } from '../publishing/problem'

function text(v: unknown, min: number, max: number) {
  if (typeof v !== 'string' || /[\x00-\x08\x0b-\x1f\x7f]/.test(v))
    throw new Problem('请检查填写内容', 400)
  const trimmed = v.trim()
  if (trimmed.length < min || trimmed.length > max) throw new Problem('请检查填写长度', 400)
  return trimmed
}
function key(id: unknown) {
  if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n)
    throw new Problem('无效编号', 400)
  return id
}
const publicState = sql`w.state IN ('published','planned','delivered')`
const visible = (
  actor: string,
) => sql`NOT EXISTS(SELECT FROM player_reports h WHERE h.target=w.owner AND h.hidden IS TRUE)
 AND NOT EXISTS(SELECT FROM blocks b WHERE (b.owner=${actor} AND b.target=w.owner) OR (b.target=${actor} AND b.owner=w.owner))`
const changed = () => new Problem('内容已变化，请刷新后再试', 409)

export class Wishes {
  constructor(private db: Database) {}
  async list(actor: string, view: WishView, after?: string, admin = false): Promise<WishPage> {
    const mine = view === 'mine'
    if (
      !(
        admin ? ['review', 'reports', 'archive', 'public'] : ['latest', 'mine', 'voted', 'planned']
      ).includes(view)
    )
      throw new Problem('无效筛选条件', 400)
    if (!actor && (mine || view === 'voted')) throw new Problem('请先登录', 401)
    const filter =
      view === 'review'
        ? sql`w.state='pending'`
        : view === 'archive'
          ? sql`w.state IN ('rejected','hidden')`
          : view === 'reports'
            ? sql`r.id IS NOT NULL`
            : mine
              ? sql`w.owner=${actor}`
              : view === 'voted'
                ? sql`${publicState} AND v.owner IS NOT NULL`
                : view === 'planned'
                  ? sql`w.state IN ('planned','delivered')`
                  : publicState
    const { rows } = await this.db.execute<Wish>(sql`
   SELECT w.id::text AS id,w.title,w.detail,w.created,p.name AS author,w.state,w.revision,w.feedback,
    w.owner=${actor} AS mine,v.owner IS NOT NULL AS voted,
    coalesce((SELECT sum(amount) FROM wish_counts WHERE wish=w.id),0)::int AS votes,
    EXISTS(SELECT FROM wish_reports WHERE wish=w.id AND owner=${actor}) AS reported
    ${admin ? sql`, CASE WHEN r.id IS NOT NULL THEN json_build_object('id',r.id::text,'reason',r.reason) END AS complaint` : sql.empty()}
   FROM wishes w JOIN players p ON p.id=w.owner LEFT JOIN wish_votes v ON v.wish=w.id AND v.owner=${actor}
   ${admin ? sql`LEFT JOIN LATERAL (SELECT id,reason FROM wish_reports WHERE wish=w.id AND result IS NULL ORDER BY id LIMIT 1) r ON true` : sql.empty()}
   WHERE ${filter} ${admin || mine ? sql.empty() : sql`AND ${visible(actor)}`}
    ${after ? sql`AND w.id<${key(after)}` : sql.empty()} ORDER BY w.id DESC LIMIT 13`)
    return { items: rows.slice(0, 12), cursor: rows.length > 12 ? rows[11].id : null }
  }
  private async canWrite(tx: Pick<Database, 'execute'>, actor: string) {
    if (
      (await tx.execute(sql`SELECT FROM player_reports WHERE target=${actor} AND hidden IS TRUE`)).rows
        .length
    )
      throw new Problem('账号的社交功能已受限', 403)
  }
  async discussion(actor: string, id: string) {
    key(id)
    const { rows } = await this.db.execute(
      sql`SELECT w.id FROM wishes w WHERE w.id=${id} AND ${publicState} AND ${visible(actor)}`,
    )
    if (!rows.length) throw changed()
    const { rows: comments } = await this.db
      .execute(sql`SELECT c.id::text,p.name AS author,c.body,c.created FROM wish_comments c JOIN players p ON p.id=c.owner
      JOIN wishes w ON w.id=c.wish WHERE c.wish=${id} AND NOT c.hidden AND ${publicState} AND ${visible(actor)}
      AND NOT EXISTS(SELECT FROM player_reports h WHERE h.target=c.owner AND h.hidden)
      AND NOT EXISTS(SELECT FROM blocks b WHERE (b.owner=${actor} AND b.target=c.owner) OR (b.target=${actor} AND b.owner=c.owner))
      ORDER BY c.id DESC LIMIT 30`)
    const { rows: games } = await this.db
      .execute(sql`SELECT l.game,v.manifest->>'title' AS title FROM wish_links l JOIN versions v USING(snapshot)
      JOIN game_channels c ON c.game=l.game AND c.community=l.snapshot JOIN wishes w ON w.id=l.wish
      JOIN game_owners o ON o.game=l.game WHERE l.wish=${id} AND NOT c.blocked AND ${publicState} AND ${visible(actor)} AND ${this.allowedCreator(actor)}
      ORDER BY l.id DESC LIMIT 20`)
    return { comments, games }
  }
  private allowedCreator(actor: string) {
    return sql`NOT EXISTS(SELECT FROM player_reports h WHERE h.target=o.owner AND h.hidden)
      AND NOT EXISTS(SELECT FROM blocks b WHERE (b.owner=${actor} AND b.target=o.owner) OR (b.target=${actor} AND b.owner=o.owner))`
  }
  async reply(actor: string, id: string, data: { body?: unknown; nonce?: unknown }) {
    key(id)
    const body = text(data?.body, 1, 320),
      nonce = data?.nonce
    if (
      typeof nonce !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(nonce)
    )
      throw new Problem('无效的提交编号', 400)
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM players WHERE id=${actor} FOR UPDATE`)
      await this.canWrite(tx, actor)
      const { rows } = await tx.execute(
        sql`SELECT w.id FROM wishes w WHERE w.id=${id} AND ${publicState} AND ${visible(actor)} FOR SHARE OF w`,
      )
      if (!rows.length) throw changed()
      const {
        rows: [prior],
      } = await tx.execute(
        sql`SELECT wish::text,body FROM wish_comments WHERE owner=${actor} AND nonce=${nonce}`,
      )
      if (prior) {
        if (prior.wish !== id || prior.body !== body) throw changed()
        return { ok: true }
      }
      if (
        (
          await tx.execute(
            sql`SELECT FROM wish_comments WHERE owner=${actor} AND created>now()-interval '1 minute' LIMIT 1 OFFSET 9`,
          )
        ).rows.length
      )
        throw new Problem('讨论太频繁，请稍后再试', 429)
      await tx.execute(
        sql`INSERT INTO wish_comments(wish,owner,nonce,body) VALUES(${id},${actor},${nonce},${body})`,
      )
      return { ok: true }
    })
  }
  async updates(actor: string) {
    const { rows: items } = await this.db
      .execute(sql`SELECT l.id::text,v.manifest->>'title' AS title,l.game,l.created,l.seen AS read FROM wish_links l
      JOIN wishes w ON w.id=l.wish JOIN versions v ON v.snapshot=l.snapshot JOIN game_channels c ON c.game=l.game AND c.community=l.snapshot
      JOIN game_owners o ON o.game=l.game WHERE l.recipient=${actor} AND NOT c.blocked AND ${publicState} AND ${visible(actor)} AND ${this.allowedCreator(actor)}
      ORDER BY l.id DESC LIMIT 30`)
    return { items }
  }
  async seen(actor: string, id: string) {
    const { rows } = await this.db.execute(
      sql`UPDATE wish_links SET seen=true WHERE id=${key(id)} AND recipient=${actor} RETURNING id`,
    )
    if (!rows.length) throw changed()
    return { ok: true }
  }
  async moderateDiscussion(id?: string) {
    if (id !== undefined) {
      await this.db.execute(sql`UPDATE wish_comments SET hidden=true WHERE id=${key(id)}`)
      return { ok: true }
    }
    return {
      items: (
        await this.db
          .execute(sql`SELECT c.id::text,w.title,c.body FROM wish_comments c JOIN wishes w ON w.id=c.wish
      WHERE NOT c.hidden ORDER BY c.id DESC LIMIT 50`)
      ).rows,
    }
  }
  async post(actor: string, data: { nonce?: unknown; title?: unknown; detail?: unknown }) {
    const title = text(data?.title, 2, 60),
      detail = text(data?.detail, 2, 600),
      nonce = data?.nonce
    if (
      typeof nonce !== 'string' ||
      !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(nonce)
    )
      throw new Problem('无效的提交编号', 400)
    return this.db.transaction(async (tx) => {
      await this.canWrite(tx, actor)
      await tx.execute(sql`SELECT id FROM players WHERE id=${actor} FOR UPDATE`)
      const {
        rows: [old],
      } = await tx.execute<{ id: string; title: string; detail: string }>(
        sql`SELECT id::text,title,detail FROM wishes WHERE owner=${actor} AND nonce=${nonce}`,
      )
      if (old) {
        if (old.title !== title || old.detail !== detail) throw changed()
        return { id: old.id }
      }
      const { rows } = await tx.execute<{ id: string }>(sql`INSERT INTO wishes(owner,title,detail,nonce)
     SELECT ${actor},${title},${detail},${nonce}::uuid WHERE
       (SELECT count(*) FROM wishes WHERE owner=${actor} AND state='pending')<5 RETURNING id::text`)
      if (!rows.length) throw new Problem('待审愿望已达上限，请稍后再试', 429)
      return rows[0]
    })
  }
  async interact(
    actor: string,
    id: string,
    action: 'vote' | 'report',
    body: { on?: unknown; reason?: unknown },
  ) {
    key(id)
    return this.db.transaction(async (tx) => {
      await this.canWrite(tx, actor)
      const {
        rows: [item],
      } = await tx.execute<{ owner: string }>(
        sql`SELECT w.owner FROM wishes w WHERE w.id=${id} AND ${publicState} AND ${visible(actor)} FOR SHARE OF w`,
      )
      if (!item) throw new Problem('愿望不可用', 404)
      if (action === 'report') {
        if (item.owner === actor) throw new Problem('无法举报自己', 400)
        const reason = text(body?.reason, 2, 240)
        await tx.execute(
          sql`INSERT INTO wish_reports(wish,owner,reason) VALUES(${id},${actor},${reason}) ON CONFLICT(wish,owner) DO NOTHING`,
        )
        return { reported: true }
      }
      if (typeof body?.on !== 'boolean') throw new Problem('请检查投票状态', 400)
      if (body.on)
        await tx.execute(
          sql`INSERT INTO wish_votes(wish,owner) VALUES(${id},${actor}) ON CONFLICT DO NOTHING`,
        )
      else await tx.execute(sql`DELETE FROM wish_votes WHERE wish=${id} AND owner=${actor}`)
      const {
        rows: [result],
      } = await tx.execute<{
        votes: number
        voted: boolean
      }>(sql`SELECT coalesce(sum(amount),0)::int AS votes,
       EXISTS(SELECT FROM wish_votes WHERE wish=${id} AND owner=${actor}) AS voted FROM wish_counts WHERE wish=${id}`)
      return result
    })
  }
  async moderate(
    operator: string,
    id: string,
    body: { action?: WishAction; revision?: number; feedback?: string; complaint?: string },
  ) {
    key(id)
    const action = body?.action,
      revision = body?.revision
    if (!action || !Number.isSafeInteger(revision)) throw new Problem('无效审核', 400)
    const feedback = text(body.feedback ?? '', action === 'published' ? 0 : 2, 240)
    return this.db.transaction(async (tx) => {
      const {
        rows: [record],
      } = await tx.execute<{ revision: number; state: WishState }>(
        sql`SELECT revision,state FROM wishes WHERE id=${id} FOR UPDATE`,
      )
      if (!record || record.revision !== revision) throw changed()
      const dismissal = action === 'dismiss'
      const complaint = dismissal ? key(body.complaint) : null
      if (dismissal) {
        if (
          !(
            await tx.execute(sql`UPDATE wish_reports SET result='dismiss',resolved=now()
         WHERE id=${complaint} AND wish=${id} AND result IS NULL RETURNING id`)
          ).rows.length
        )
          throw changed()
      } else {
        if (!wishActions[record.state].includes(action)) throw changed()
        if (action === 'hidden')
          await tx.execute(
            sql`UPDATE wish_reports SET result='hidden',resolved=now() WHERE wish=${id} AND result IS NULL`,
          )
      }
      await tx.execute(sql`UPDATE wishes SET revision=revision+1,state=CASE WHEN ${dismissal} THEN state ELSE ${action} END,
       feedback=CASE WHEN ${dismissal} THEN feedback ELSE ${feedback} END WHERE id=${id}`)
      await tx.execute(sql`INSERT INTO wish_decisions(wish,revision,operator,action,feedback,complaint)
      VALUES(${id},${record.revision + 1},${operator},${action},${feedback},${complaint})`)
      return { revision: record.revision + 1 }
    })
  }
}
