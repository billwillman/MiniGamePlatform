import type { Database } from '../../infrastructure/database'
import { and, eq, sql } from 'drizzle-orm'
import { runs, saves } from '../../../db/schema/player'
import { games } from '../../../db/schema/publishing'
import { validData, validSlot, type Save, type SaveWrite } from '@mini/contracts'
import { Problem } from '../publishing/problem'
const fields = { revision: saves.revision, data: saves.data, score: saves.score, updated: saves.updated }
export class Progress {
  constructor(private db: Database) {}
  async read(owner: string, game: string, slot: string): Promise<Save> {
    if (!validSlot(slot)) throw new Problem('无效的存档槽', 400)
    const [row] = await this.db
      .select(fields)
      .from(saves)
      .where(and(eq(saves.owner, owner), eq(saves.game, game), eq(saves.slot, slot)))
    return row ?? { revision: 0, data: null, score: 0, updated: '' }
  }
  async write(owner: string, game: string, slot: string, input: SaveWrite): Promise<Save> {
    const { run, revision, data, score } = input
    const { replay, snapshot, ruleVersion } = input as SaveWrite & {
      replay?: boolean
      snapshot?: string
      ruleVersion?: number
    }
    const restored = import.meta.env.VITE_P50 === '1' && replay === true
    if (
      restored &&
      (!snapshot ||
        !/^[a-f0-9]{64}$/.test(snapshot) ||
        !Number.isSafeInteger(ruleVersion) ||
        !ruleVersion)
    )
      throw new Problem('无效的补交记录', 400)
    if (
      !validSlot(slot) ||
      typeof run !== 'string' ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      revision >= 2147483647 ||
      !Number.isSafeInteger(score) ||
      score < 0 ||
      score > 2147483647 ||
      (data !== null && (!validData(data) || Buffer.byteLength(data) > 16384))
    )
      throw new Problem('存档格式无效或超过 16 KiB', 400)
    return this.db.transaction(async (tx) => {
      const [play] = await tx
        .select({ id: runs.id })
        .from(runs)
        .innerJoin(games, eq(games.id, runs.game))
        .where(
          and(
            eq(runs.id, run),
            eq(runs.owner, owner),
            eq(runs.game, game),
            eq(runs.snapshot, games.live),
            restored
              ? sql`${runs.snapshot}=${snapshot} AND EXISTS (SELECT 1 FROM versions v WHERE v.snapshot=${snapshot} AND v.approved AND v.game=${game}
              AND coalesce(v.manifest->'sdk'->>'ruleVersion','1')=${String(ruleVersion)})`
              : eq(runs.finished, false),
            sql`${runs.started}>now()-interval '1 day'`,
          ),
        )
        // Concurrent saves share a read lock on the live pointer. Only this slot uses CAS.
        .for('share')
      if (!play) throw new Problem('当前游戏版本或游玩记录已失效', 409)
      const result =
        revision === 0
          ? await tx
              .insert(saves)
              .values({ owner, game, slot, revision: 1, data, score })
              .onConflictDoNothing()
              .returning(fields)
          : await tx
              .update(saves)
              .set({ revision: revision + 1, data, score, updated: sql`now()` })
              .where(
                and(
                  eq(saves.owner, owner),
                  eq(saves.game, game),
                  eq(saves.slot, slot),
                  eq(saves.revision, revision),
                ),
              )
              .returning(fields)
      if (!result.length && restored) {
        const [current] = await tx
          .select(fields)
          .from(saves)
          .where(and(eq(saves.owner, owner), eq(saves.game, game), eq(saves.slot, slot)))
        if (current?.revision === revision + 1 && current.data === data && current.score === score)
          return current
      }
      if (!result.length) throw new Problem('其他设备已更新存档，本次没有覆盖', 409)
      return result[0]
    })
  }
}
