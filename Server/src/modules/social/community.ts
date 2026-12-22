import { randomUUID } from 'node:crypto'
import { and, eq, desc, sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import { comments, reports, reactions, players } from '../../../db/schema/player'
import type { Community, Review } from '@mini/contracts'
import { Problem } from '../publishing/problem'
import { Threads } from './threads'

export class Social {
  private threads?: Threads
  constructor(
    private db: Database,
    extended = false,
  ) {
    if (extended) this.threads = new Threads(db)
  }
  async read(game: string, viewer: string): Promise<Community> {
    const {
      rows: [summary],
    } = await this.db.execute<{ likes: number; liked: boolean }>(sql`
      SELECT coalesce(sum(value),0)::float8 AS likes,exists(SELECT 1 FROM reactions
      WHERE owner=${viewer} AND game=${game} AND kind='like') AS liked
      FROM game_counts WHERE game=${game} AND metric='like'`)
    if (this.threads) {
      const comments = await this.threads.read(game, viewer)
      return { ...summary, comments: comments.items }
    }
    const replies = await this.db
      .select({
        id: comments.id,
        body: comments.body,
        created: comments.created,
        author: players.name,
        reported: sql<boolean>`exists(select 1 from reports r where r.comment=${comments.id} and r.owner=${viewer})`,
      })
      .from(comments)
      .innerJoin(players, eq(comments.author, players.id))
      .where(and(eq(comments.game, game), eq(comments.hidden, false)))
      .orderBy(desc(comments.created))
      .limit(50)
    return { ...summary, comments: replies }
  }
  async react(game: string, owner: string, kind: unknown, on: unknown) {
    if ((kind !== 'like' && kind !== 'favorite') || typeof on !== 'boolean')
      throw new Problem('请选择有效操作', 400)
    if (kind === 'like' && this.threads) return this.threads.like(game, owner, on)
    if (on) await this.db.insert(reactions).values({ owner, game, kind }).onConflictDoNothing()
    else
      await this.db
        .delete(reactions)
        .where(and(eq(reactions.owner, owner), eq(reactions.game, game), eq(reactions.kind, kind)))
  }
  async comment(game: string, author: string, input: unknown) {
    if (this.threads) return this.threads.post(game, author, input)
    const body = typeof input === 'string' ? input.trim() : ''
    if (!body || body.length > 280 || body.includes('\0'))
      throw new Problem('请输入 1 到 280 个字符', 400)
    await this.db.insert(comments).values({ id: randomUUID(), game, author, body })
  }
  async report(game: string, owner: string, id: string) {
    if (this.threads) return this.threads.report(game, owner, id)
    const [item] = await this.db
      .select({ id: comments.id })
      .from(comments)
      .where(and(eq(comments.id, id), eq(comments.game, game), eq(comments.hidden, false)))
    if (!item) throw new Problem('评论已不可用', 404)
    await this.db.insert(reports).values({ comment: id, owner }).onConflictDoNothing()
  }
  async reviews(): Promise<Review[]> {
    const count = sql<number>`count(${reports.owner})::int`
    return this.db
      .select({
        id: comments.id,
        game: comments.game,
        body: comments.body,
        author: players.name,
        created: comments.created,
        hidden: comments.hidden,
        reports: count,
      })
      .from(comments)
      .innerJoin(players, eq(comments.author, players.id))
      .leftJoin(reports, eq(reports.comment, comments.id))
      .groupBy(comments.id, players.name)
      .orderBy(comments.hidden, desc(count), desc(comments.created))
      .limit(100)
  }
  async moderate(id: string, hidden: unknown) {
    if (typeof hidden !== 'boolean') throw new Problem('请选择显示状态', 400)
    const rows = await this.db
      .update(comments)
      .set({ hidden })
      .where(eq(comments.id, id))
      .returning({ id: comments.id })
    if (!rows.length) throw new Problem('未找到评论', 404)
  }
}
