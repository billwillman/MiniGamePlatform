import { sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import type { Database } from '../../infrastructure/database'
import { Problem } from './problem'
import { digest } from './archive'

export const terms = 'lab-v1'
export async function quota(db: Database, owner: string) {
  const [row] = (
    await db.execute<{ accepted: boolean; expanded: boolean }>(sql`SELECT
 EXISTS(SELECT FROM studio_agreements WHERE owner=${owner} AND version=${terms}) AS accepted,
 EXISTS(SELECT FROM game_owners o JOIN versions v ON v.game=o.game WHERE o.owner=${owner} AND v.approved) AS expanded`)
  ).rows
  return { version: terms, accepted: row.accepted, mib: row.expanded ? 64 : 32 }
}
export async function consent(db: Database, owner: string) {
  if (!(await quota(db, owner)).accepted)
    throw new Problem('请先在创作者中心确认联测与媒体使用说明', 409)
}
const gone = () => new Problem('联测已结束或暂不可用', 404)
export async function testInfo(db: Database, token: string) {
  if (!/^[a-f0-9-]{36}$/.test(token)) throw gone()
  const [item] = (
    await db.execute<{
      id: string
      snapshot: string
      expires: string
      number: number
      manifest: object
    }>(sql`
 SELECT p.game AS id,p.snapshot,p.expires,v.number,v.manifest
 FROM creator_playtests p JOIN versions v USING(game,snapshot)
 JOIN game_channels c ON c.game=p.game AND NOT c.blocked
 JOIN creator_profiles a ON a.owner=p.owner AND a.status='active'
 JOIN studio_trials t ON t.snapshot=p.snapshot AND t.state='pass'
 WHERE p.code_hash=${digest(token)} AND p.expires>now() AND NOT p.revoked`)
  ).rows
  if (!item) throw gone()
  return item
}

export async function changeTest(
  db: Database,
  id: string,
  snapshot: string,
  owner: string,
  body: { action: string; hours?: number; hash?: string },
) {
  if (body?.action === 'revoke' && typeof body.hash === 'string') {
    const r =
      await db.execute(sql`UPDATE creator_playtests SET revoked=true WHERE game=${id} AND snapshot=${snapshot}
   AND owner=${owner} AND code_hash=${body.hash} RETURNING game`)
    if (!r.rows.length) throw gone()
    return {}
  }
  const hours = body?.hours ?? 1
  if (body?.action !== 'create' || ![1, 6, 24].includes(hours)) throw new Problem('无效的联测设置')
  await consent(db, owner)
  return db.transaction(async (tx) => {
    const token = randomUUID()
    const valid = await tx.execute(sql`SELECT 1 FROM game_channels c JOIN versions v USING(game)
    JOIN studio_trials t ON t.snapshot=v.snapshot WHERE c.game=${id} AND NOT c.blocked
    AND v.snapshot=${snapshot} AND t.state='pass' FOR UPDATE OF c`)
    if (!valid.rows.length) throw new Problem('仅可分享通过试跑的版本', 409)
    await tx.execute(
      sql`UPDATE creator_playtests SET revoked=true WHERE snapshot=${snapshot} AND expires<=now() AND NOT revoked`,
    )
    await tx.execute(sql`DELETE FROM creator_playtests WHERE code_hash IN(SELECT code_hash FROM creator_playtests
   WHERE expires<now()-interval '30 days' ORDER BY expires LIMIT 10 FOR UPDATE SKIP LOCKED)`)
    const hash = digest(token)
    const result =
      await tx.execute(sql`INSERT INTO creator_playtests(code_hash,game,snapshot,owner,expires)
   VALUES(${hash},${id},${snapshot},${owner},now()+${hours}::int*interval '1 hour') ON CONFLICT DO NOTHING RETURNING expires`)
    if (!result.rows.length) throw new Problem('已有有效链接，请先撤销后再创建', 409)
    return { token, hash, expires: result.rows[0].expires }
  })
}
export async function feedback(db: Database, token: string, body: { ticket: string; note: string }) {
  await testInfo(db, token)
  if (
    typeof body?.ticket !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(body.ticket) ||
    typeof body.note !== 'string' ||
    !body.note.trim() ||
    body.note.length > 300 ||
    body.note.includes('\0')
  )
    throw new Problem('请填写 1–300 字反馈')
  const hash = digest(token)
  await db.transaction(async (tx) => {
    const live = await tx.execute(
      sql`SELECT 1 FROM creator_playtests WHERE code_hash=${hash} AND expires>now() AND NOT revoked FOR UPDATE`,
    )
    if (!live.rows.length) throw gone()
    if (
      (await tx.execute(sql`SELECT 1 FROM playtest_feedback WHERE code_hash=${hash} OFFSET 99 LIMIT 1`))
        .rows.length
    )
      throw new Problem('本次联测的反馈已满', 429)
    await tx.execute(
      sql`INSERT INTO playtest_feedback(code_hash,ticket,note) VALUES(${hash},${body.ticket},${body.note.trim()}) ON CONFLICT DO NOTHING`,
    )
  })
}
