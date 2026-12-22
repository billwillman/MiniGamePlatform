import { sql, type SQL } from 'drizzle-orm'
import type { Person, PublicPlayer, SocialPage, SocialReport } from '@mini/contracts'
import type { Database } from '../../infrastructure/database'
import { Problem } from '../publishing/problem'

export const pageSize = 20
export function cursor(before?: string) {
  if (before === undefined) return Number.MAX_SAFE_INTEGER
  if (!/^[1-9][0-9]{0,15}$/.test(before) || !Number.isSafeInteger(Number(before)))
    throw new Problem('分页位置无效', 400)
  return Number(before)
}
export function page<T extends { seq: string }>(rows: T[]): SocialPage<Omit<T, 'seq'>> {
  const next = rows.length > pageSize ? rows[pageSize - 1].seq : null
  return { items: rows.slice(0, pageSize).map(({ seq, ...item }) => item), next }
}
export function textInput(value: unknown, max: number) {
  const result = typeof value === 'string' ? value.trim() : ''
  if (!result || result.length > max || result.includes('\0'))
    throw new Problem('请填写 1 到 ' + max + ' 个字符', 400)
  return result
}
export function visible(viewer: string, target: SQL) {
  return sql`NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.owner=${viewer} AND b.target=${target})
     OR (b.target=${viewer} AND b.owner=${target}))
     AND NOT EXISTS (SELECT 1 FROM player_reports r WHERE r.target=${target} AND r.hidden IS TRUE)`
}
export const identity = sql`json_build_object('id',p.id,'name',p.name,'avatar',coalesce(pr.avatar,''))`
export async function writable(db: Database, owner: string) {
  const { rows } = await db.execute(
    sql`SELECT 1 FROM player_reports WHERE target=${owner} AND hidden IS TRUE`,
  )
  if (rows.length) throw new Problem('你的社交功能已暂停', 403)
}
// Ordered pair scope prevents follow/block races across replicas without
// serializing all incoming follows on a popular player row.
export async function lockPair(db: Database, a: string, b: string) {
  const [first, second] = [a, b].sort()
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${first}),hashtext(${second}))`)
}
async function checkTarget(db: Database, owner: string, target: string) {
  if (owner === target) throw new Problem('不能对自己执行该操作', 400)
  const { rows } = await db.execute(sql`SELECT 1 FROM players WHERE id=${target}`)
  if (!rows.length) throw new Problem('找不到该玩家', 404)
}
export class Members {
  constructor(private db: Database) {}
  async profile(viewer: string, id: string): Promise<PublicPlayer> {
    const {
      rows: [player],
    } = await this.db.execute<PublicPlayer>(sql`
      SELECT p.id,p.name,coalesce(pr.avatar,'') AS avatar,coalesce(pr.bio,'') AS bio,
        coalesce(cp.status='active',false) AS creator,
        coalesce(c.following,0)::float8 AS following,coalesce(c.followers,0)::float8 AS followers,
        exists(SELECT FROM follows WHERE owner=${viewer} AND target=p.id) AS followed,
        exists(SELECT FROM player_reports WHERE target=p.id AND hidden IS TRUE) AS restricted
      FROM players p LEFT JOIN player_profiles pr ON pr.owner=p.id
      LEFT JOIN creator_profiles cp ON cp.owner=p.id
      LEFT JOIN LATERAL (SELECT sum(total) FILTER(WHERE incoming) AS followers,
        sum(total) FILTER(WHERE NOT incoming) AS following FROM follow_counts WHERE player=p.id) c ON true
      WHERE p.id=${id} AND (p.id=${viewer} OR (${visible(viewer, sql`p.id`)}))`)
    if (!player) throw new Problem('暂时无法查看该主页', 404)
    return player
  }
  async people(viewer: string, id: string, list: string, before?: string): Promise<SocialPage<Person>> {
    if (!['following', 'followers', 'blocked'].includes(list)) throw new Problem('列表不存在', 400)
    if (list === 'blocked' && (!viewer || viewer !== id)) throw new Problem('屏蔽列表仅本人可见', 403)
    await this.profile(viewer, id)
    const [relation, source, target] =
      list === 'blocked'
        ? [sql`blocks`, sql`e.owner`, sql`e.target`]
        : list === 'followers'
          ? [sql`follows`, sql`e.target`, sql`e.owner`]
          : [sql`follows`, sql`e.owner`, sql`e.target`]
    const { rows } = await this.db.execute<Person & { seq: string }>(sql`
      SELECT e.seq::text AS seq,p.id,p.name,coalesce(pr.avatar,'') AS avatar
      FROM ${relation} e JOIN players p ON p.id=${target} LEFT JOIN player_profiles pr ON pr.owner=p.id
      WHERE ${source}=${id} AND e.seq<${cursor(before)}
        AND ${list === 'blocked' ? sql`true` : visible(viewer, sql`p.id`)}
      ORDER BY e.seq DESC LIMIT ${pageSize + 1}`)
    return page(rows)
  }
  async relate(owner: string, target: string, action: 'follow' | 'block', on: unknown) {
    if (typeof on !== 'boolean') throw new Problem('请选择有效操作', 400)
    await this.db.transaction(async (tx) => {
      await checkTarget(tx, owner, target)
      await lockPair(tx, owner, target)
      if (action === 'block' && !on) {
        await tx.execute(sql`DELETE FROM blocks WHERE owner=${owner} AND target=${target}`)
        return
      }
      if (action === 'follow' && on) {
        await writable(tx, owner)
        const { rows } = await tx.execute(
          sql`SELECT 1 FROM players p WHERE id=${target} AND ${visible(owner, sql`p.id`)}`,
        )
        if (!rows.length) throw new Problem('无法关注这位玩家', 403)
        await tx.execute(sql`WITH added AS (
          INSERT INTO follows(owner,target) VALUES (${owner},${target}) ON CONFLICT DO NOTHING RETURNING owner,target
        ) INSERT INTO social_notices(recipient,actor,kind) SELECT target,owner,'follow' FROM added ON CONFLICT DO NOTHING`)
        return
      }
      const block = action === 'block'
      if (block)
        await tx.execute(
          sql`INSERT INTO blocks(owner,target) VALUES (${owner},${target}) ON CONFLICT DO NOTHING`,
        )
      await tx.execute(sql`DELETE FROM follows WHERE (owner=${owner} AND target=${target})
          OR (${block} AND owner=${target} AND target=${owner})`)
      await tx.execute(sql`DELETE FROM social_notices WHERE kind='follow' AND ((actor=${owner} AND recipient=${target})
          OR (${block} AND actor=${target} AND recipient=${owner}))`)
    })
  }
  async report(owner: string, target: string, reason: unknown) {
    await checkTarget(this.db, owner, target)
    await this.db.execute(sql`INSERT INTO player_reports(owner,target,reason)
      VALUES(${owner},${target},${textInput(reason, 240)}) ON CONFLICT DO NOTHING`)
  }
  async reports(hidden: boolean, after?: string): Promise<SocialReport[]> {
    const { rows } = await this.db
      .execute<SocialReport>(sql`SELECT r.id::text AS id,r.target,p.name,coalesce(pr.bio,'') AS bio,r.reason,r.created,r.hidden
      FROM player_reports r JOIN players p ON p.id=r.target LEFT JOIN player_profiles pr ON pr.owner=r.target
      WHERE ${hidden ? sql`r.hidden IS TRUE` : sql`r.hidden IS NULL`} AND r.id>${after === undefined ? 0 : cursor(after)}
      ORDER BY r.id LIMIT 50`)
    return rows
  }
  async review(id: string, hidden: unknown, restore = false) {
    if (typeof hidden !== 'boolean' || (restore && hidden)) throw new Problem('无效的审核操作', 400)
    const { rows } = await this.db
      .execute(
        sql`UPDATE player_reports SET hidden=${hidden},reviewed=now()
      WHERE id=${cursor(id)} AND ${restore ? sql`hidden IS TRUE` : sql`hidden IS NULL`}
      RETURNING id`,
      )
      .catch((error: unknown) => {
        if ((error as { cause?: { code?: string } }).cause?.code === '23505')
          throw new Problem('该玩家已被限制，请刷新列表', 409)
        throw error
      })
    if (!rows.length) throw new Problem('举报状态已更新，请刷新列表', 409)
  }
}
