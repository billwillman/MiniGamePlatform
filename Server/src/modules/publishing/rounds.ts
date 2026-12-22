import { sql } from 'drizzle-orm'
import type { ReviewRound } from '@mini/contracts'
import type { Database } from '../../infrastructure/database'
import { Problem } from './problem'
import { textInput } from '../social/members'

type Db = Pick<Database, 'execute'>
const conflict = () => new Problem('审核进度已变更，请刷新后重试', 409)
const fields = sql`r.revision,v.number,r.snapshot,r.stamp,r.state,r.issues,r.replies,r.generation,r.appeal,r.finding,r.candidate,r.changed`

export async function history(db: Db, id: string) {
  return (
    await db.execute<ReviewRound>(sql`SELECT ${fields}
   FROM review_rounds r JOIN versions v ON v.snapshot=r.snapshot
   WHERE r.game=${id} ORDER BY r.revision DESC LIMIT 12`)
  ).rows
}

// All writers take the game lock first, including publication decisions.
export async function respond(
  db: Database,
  id: string,
  snapshot: string,
  actor: string,
  ops: boolean,
  data: Record<string, unknown>,
) {
  if (!Number.isSafeInteger(data?.revision) || !Number.isSafeInteger(data?.stamp))
    throw new Problem('请指定审核轮次', 400)
  await db.transaction(async (tx) => {
    const {
      rows: [game],
    } = await tx.execute(sql`SELECT c.blocked,o.owner
      FROM games g JOIN game_channels c ON c.game=g.id JOIN game_owners o USING(game)
      JOIN creator_profiles p ON p.owner=o.owner AND p.status='active'
      WHERE g.id=${id} FOR UPDATE OF g FOR SHARE OF p`)
    if (!game || game.blocked || (!ops && game.owner !== actor))
      throw new Problem('当前不能处理此作品', 403)
    const {
      rows: [r],
    } = await tx.execute<ReviewRound>(sql`SELECT * FROM review_rounds WHERE game=${id}
      ORDER BY revision DESC LIMIT 1 FOR UPDATE`)
    if (!r || r.revision !== data.revision || r.stamp !== data.stamp || r.snapshot !== snapshot)
      throw conflict()
    const text = textInput(data.text, 320)
    if (ops) {
      if (r.state !== 'appealed' || typeof data.allow !== 'boolean') throw conflict()
      const state = data.allow
        ? 'waived'
        : Object.keys(r.replies).length === r.issues.length
          ? 'answered'
          : 'open'
      await tx.execute(sql`UPDATE review_rounds SET finding=${text},arbiter=${actor},state=${state},changed=now(),stamp=stamp+1
        WHERE game=${id} AND revision=${r.revision}`)
    } else {
      if (!['open', 'answered'].includes(r.state)) throw conflict()
      if (data.action === 'appeal') {
        if (r.appeal) throw conflict()
        await tx.execute(sql`UPDATE review_rounds SET appeal=${text},state='appealed',changed=now(),stamp=stamp+1
          WHERE game=${id} AND revision=${r.revision}`)
      } else {
        const i = data.item
        if (
          data.action !== 'reply' ||
          typeof i !== 'number' ||
          !Number.isInteger(i) ||
          i < 0 ||
          i >= r.issues.length
        )
          throw new Problem('请选择一个整改项', 400)
        const replies = { ...r.replies, [i]: text }
        const state = Object.keys(replies).length === r.issues.length ? 'answered' : 'open'
        await tx.execute(sql`UPDATE review_rounds SET replies=${JSON.stringify(replies)}::jsonb,state=${state},changed=now(),stamp=stamp+1
          WHERE game=${id} AND revision=${r.revision}`)
      }
    }
  })
}

export async function applyReview(
  tx: Db,
  id: string,
  snapshot: string,
  action: string,
  revision: number,
  actor: string,
  issues?: string[],
) {
  if (!['reject', 'approve', 'submit', 'withdraw', 'cancel', 'block', 'rollback'].includes(action))
    return
  const {
    rows: [r],
  } = await tx.execute<ReviewRound>(
    sql`SELECT * FROM review_rounds WHERE game=${id} ORDER BY revision DESC LIMIT 1 FOR UPDATE`,
  )
  if (r && !['approved', 'returned'].includes(r.state)) {
    if (action === 'submit') {
      if (!['answered', 'waived'].includes(r.state))
        throw new Problem('请先逐项回复整改意见或等待申诉处理', 409)
      const {
        rows: [trial],
      } = await tx.execute(
        sql`SELECT state,generation FROM studio_trials WHERE snapshot=${snapshot} FOR SHARE`,
      )
      if (
        trial?.state !== 'pass' ||
        (r.snapshot === snapshot && r.state !== 'waived' && Number(trial.generation) <= r.generation)
      )
        throw new Problem('请先完成整改后的复测，或上传并试跑新版', 409)
      await tx.execute(sql`UPDATE review_rounds SET state='submitted',candidate=${snapshot},stamp=stamp+1,changed=now()
          WHERE game=${id} AND revision=${r.revision}`)
    } else if (r.state === 'submitted' && (r.candidate === snapshot || action === 'block')) {
      const state =
        action === 'approve'
          ? 'approved'
          : action === 'reject'
            ? 'returned'
            : r.finding && Object.keys(r.replies).length < r.issues.length
              ? 'waived'
              : 'answered'
      await tx.execute(sql`UPDATE review_rounds SET state=${state},stamp=stamp+1,changed=now()
          WHERE game=${id} AND revision=${r.revision}`)
    }
  }
  // Single-reason legacy decisions remain readable without creating mandatory tasks.
  if (action === 'reject' && issues !== undefined) {
    if (!Array.isArray(issues) || !issues.length || issues.length > 6)
      throw new Problem('每轮请列出 1 到 6 项整改意见', 400)
    const items = issues.map((item) => textInput(item, 240))
    await tx.execute(sql`INSERT INTO review_rounds(game,revision,snapshot,issues,generation,state,reviewer)
      SELECT ${id},${revision},${snapshot},${JSON.stringify(items)}::jsonb,generation,'open',${actor}
      FROM studio_trials WHERE snapshot=${snapshot}`)
  }
}
