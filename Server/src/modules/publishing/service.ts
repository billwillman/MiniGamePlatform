import { and, eq, desc, sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import {
  isDecision,
  isId,
  type Catalog,
  type Project,
  type Decision,
  type ChannelState,
} from '@mini/contracts'
import { games, versions, changes, type FileIndex } from '../../../db/schema/publishing'
import type { LocalStore } from '../../infrastructure/local-store'
import { digest } from './archive'
import { Problem } from './problem'

const release = {
  manifest: versions.manifest,
  snapshot: versions.snapshot,
  number: versions.number,
  bytes: versions.bytes,
  created: versions.created,
}
const conflict = () => new Problem('版本已变化，请刷新后重试', 409)
export class Publishing {
  private channels = false
  enableChannels() {
    this.channels = true
  }
  invalidate() {
    this.reading = undefined
    this.index = undefined
    this.checks.clear()
  }
  async promote(id: string, snapshot: string) {
    const { files, approved } = await this.version(id, snapshot)
    if (!approved) await this.store.promote(files)
  }
  private uploading = 0
  // One local publisher owns all writes. Reset both lookups on commit, including
  // in-flight results, so an older read cannot repopulate the new generation.
  private index?: Promise<{ text: string; etag: string }>
  private checks = new Map<string, ReturnType<Publishing['version']>>()
  playerIndex() {
    if (this.index) return this.index
    const task = this.catalog()
      .then((data) => {
        const text = JSON.stringify({ ...data, playerApi: 2, delivery: 1 })
        return { text, etag: '"' + digest(text) + '"' }
      })
      .catch((error) => {
        if (this.index === task) this.index = undefined
        throw error
      })
    this.index = task
    return task
  }
  live(id: string, snapshot: string) {
    const key = id + '/' + snapshot
    const existing = this.checks.get(key)
    if (existing) return existing
    const task = this.version(id, snapshot, true).finally(() => {
      if (this.checks.get(key) === task) this.checks.delete(key)
    })
    this.checks.set(key, task)
    return task
  }
  constructor(
    private db: Database,
    private store: Pick<LocalStore, 'stage' | 'promote' | 'readOriginal'>,
  ) {}
  private reading?: Promise<Catalog>
  catalog(): Promise<Catalog> {
    if (this.reading) return this.reading
    const read = this.queryCatalog().finally(() => {
      if (this.reading === read) this.reading = undefined
    })
    this.reading = read
    return read
  }
  private async queryCatalog(): Promise<Catalog> {
    const rows = await this.db
      .select(release)
      .from(games)
      .innerJoin(versions, eq(games.live, versions.snapshot))
      .orderBy(games.position)
    return { version: 1, games: rows }
  }
  async projects(): Promise<Project[]> {
    const rows = await this.db
      .select({
        id: games.id,
        live: games.live,
        revision: games.revision,
        version: { ...release, approved: versions.approved },
      })
      .from(games)
      .innerJoin(versions, eq(versions.game, games.id))
      .orderBy(games.position, desc(versions.number))
    const all = new Map<string, Project>()
    for (const { version, ...game } of rows) {
      if (!all.has(game.id)) all.set(game.id, { ...game, versions: [] })
      all.get(game.id)!.versions.push(version)
    }
    if (this.channels) {
      const state = await this.db.execute<ChannelState & { game: string }>(
        sql`SELECT game,community,pending,blocked
          ${
            import.meta.env.VITE_P39 === '1'
              ? sql`,(SELECT r.snapshot FROM review_rounds r
            WHERE r.game=c.game AND r.state='appealed' ORDER BY revision DESC LIMIT 1) AS appeal`
              : sql.empty()
          }
          FROM game_channels c`,
      )
      for (const { game, ...channels } of state.rows) {
        const project = all.get(game)
        if (project) project.channels = channels
      }
    }
    return [...all.values()]
  }
  async upload(buffer: Buffer, creator?: string, maxBytes?: number) {
    if (this.uploading >= (creator ? 2 : 1)) throw new Problem('正在处理另一个上传，请稍后重试', 429)
    this.uploading++
    try {
      const author = import.meta.env.VITE_P50 === '1' ? creator : undefined
      const original = author ? digest(buffer) : null
      if (author && original && maxBytes && buffer.length <= maxBytes) {
        // An identical retry after a lost response does not have to inflate or re-store the ZIP.
        const [same] = (
          await this.db.execute<{ id: string; snapshot: string; number: number; revision: number }>(sql`
          SELECT v.game id,v.snapshot,v.number,g.revision FROM engine_jobs j
          JOIN versions v ON v.snapshot=j.source JOIN games g ON g.id=v.game
          JOIN game_owners o ON o.game=v.game JOIN creator_profiles p ON p.owner=o.owner
          JOIN game_channels c ON c.game=v.game WHERE j.original=${original} AND o.owner=${author}
          AND p.status='active' AND NOT c.blocked LIMIT 1`)
        ).rows
        if (same) return { ...same, duplicate: true }
      }
      const { engine, ...meta } = await this.store.stage(buffer, maxBytes, author)
      const {
        snapshot,
        manifest: { id },
      } = meta
      return await this.db.transaction(async (tx) => {
        const inserted = await tx
          .insert(games)
          .values({ id })
          .onConflictDoNothing()
          .returning({ id: games.id })
        const [game] = await tx.select().from(games).where(eq(games.id, id)).for('update')
        if (this.channels || creator !== undefined) {
          if (
            creator !== undefined &&
            !(
              await tx.execute(
                sql`SELECT owner FROM creator_profiles WHERE owner=${creator} AND status='active' FOR SHARE`,
              )
            ).rows.length
          )
            throw new Problem('创作者权限已变更', 403)
          // Only the transaction that created this ID can claim it. Old IDs without
          // an owner row are reserved for the platform, even after an upgrade.
          if (inserted.length) {
            await tx.execute(sql`INSERT INTO game_owners(game,owner) VALUES(${id},${creator ?? null})`)
            if (creator) await tx.execute(sql`INSERT INTO game_channels(game) VALUES(${id})`)
          }
          const {
            rows: [record],
          } = await tx.execute<{ owner: string | null; blocked: boolean }>(
            sql`SELECT o.owner,c.blocked FROM game_owners o LEFT JOIN game_channels c USING(game) WHERE o.game=${id}`,
          )
          if ((record?.owner ?? null) !== (creator ?? null) || record?.blocked)
            throw new Problem('该作品 ID 已被保留或暂停发布', 403)
        }
        const [duplicate] = await tx
          .select({ number: versions.number })
          .from(versions)
          .where(eq(versions.snapshot, snapshot))
        const enqueue = async () => {
          if (import.meta.env.VITE_P50 !== '1' || !creator || !engine) return
          // Serialize only the short queue admission decision, not ZIP I/O or compression.
          await tx.execute(sql`SELECT pg_advisory_xact_lock(51026)`)
          await tx.execute(sql`INSERT INTO engine_jobs(source,engine,original,state,reason)
            SELECT ${snapshot},${engine},${original},CASE WHEN full_queue THEN 'failed' ELSE 'queued' END,
            CASE WHEN full_queue THEN '队列繁忙，请稍后重试' END FROM (
              SELECT count(*)>=128 OR count(*) FILTER(WHERE o.owner=${creator})>=4 AS full_queue
              FROM engine_jobs j JOIN versions v ON j.source=v.snapshot JOIN game_owners o ON o.game=v.game
              WHERE j.state IN ('queued','working','testing')
            ) q ON CONFLICT(source) DO NOTHING`)
        }
        if (duplicate) {
          await enqueue()
          return { id, snapshot, number: duplicate.number, revision: game.revision, duplicate: true }
        }
        const [last] = await tx
          .select({ number: versions.number })
          .from(versions)
          .where(eq(versions.game, id))
          .orderBy(desc(versions.number))
          .limit(1)
        const number = (last?.number ?? 0) + 1,
          revision = game.revision + 1
        const created = new Date().toISOString()
        await tx.insert(versions).values({ ...meta, game: id, number, created })
        await enqueue()
        await tx.update(games).set({ revision }).where(eq(games.id, id))
        await tx.insert(changes).values({
          game: id,
          revision,
          action: 'upload',
          previous: game.live,
          target: snapshot,
          created,
        })
        return { id, snapshot, number, revision, duplicate: false }
      })
    } finally {
      this.uploading--
    }
  }
  async optimizingFiles(token: string) {
    const [job] = (
      await this.db.execute<{ files: FileIndex }>(sql`SELECT preview_files files FROM engine_jobs
      WHERE preview_digest=${digest(token)} AND state='testing' AND expires>now()`)
    ).rows
    if (!job) throw new Problem('试跑已失效', 404)
    return { ...job, approved: false }
  }
  async original(id: string, snapshot: string) {
    const [job] = (
      await this.db.execute<{
        original: string
      }>(sql`SELECT j.original FROM engine_jobs j JOIN versions v ON j.source=v.snapshot
    WHERE v.game=${id} AND v.snapshot=${snapshot}`)
    ).rows
    if (!job) throw new Problem('原包不存在', 404)
    return this.store.readOriginal(job.original)
  }
  async version(id: string, snapshot: string, onlyLive = false) {
    const [row] = await this.db
      .select({ files: versions.files, approved: versions.approved })
      .from(versions)
      .innerJoin(games, eq(versions.game, games.id))
      .where(
        and(
          eq(games.id, id),
          eq(versions.snapshot, snapshot),
          onlyLive ? eq(games.live, snapshot) : undefined,
        ),
      )
    if (!row) throw new Problem('此版本不可用', 404)
    return row
  }
  async decide(id: string, decision: Decision) {
    if (!isId(id) || !isDecision(decision)) throw new Problem('请核对版本及审核信息', 400)
    const { action, snapshot, revision } = decision
    const version = await this.version(id, snapshot)
    if (
      this.channels &&
      (await this.db.execute(sql`SELECT game FROM game_channels WHERE game=${id}`)).rows.length
    )
      throw new Problem('请在创作者推荐审核中处理此作品', 409)
    if (action === 'publish' && !version.approved) await this.store.promote(version.files)
    const result = await this.db.transaction(async (tx) => {
      const [game] = await tx.select().from(games).where(eq(games.id, id)).for('update')
      if (!game || revision !== game.revision) throw conflict()
      const target = action === 'unpublish' ? null : snapshot
      if (target === game.live || (action === 'unpublish' && snapshot !== game.live)) throw conflict()
      if (action === 'rollback' && (!version.approved || !game.live))
        throw new Problem('只能回滚到曾经发布的版本', 409)
      if (action === 'publish') {
        if (game.live && version.approved) throw new Problem('请对历史版本使用回滚', 409)
        await tx.update(versions).set({ approved: true }).where(eq(versions.snapshot, snapshot))
      }
      const updated = await tx
        .update(games)
        .set({ live: target, revision: sql`${games.revision}+1` })
        .where(and(eq(games.id, id), eq(games.revision, revision)))
        .returning({ revision: games.revision })
      if (!updated.length) throw conflict()
      await tx.insert(changes).values({
        game: id,
        revision: revision + 1,
        action,
        previous: game.live,
        target,
        created: new Date().toISOString(),
      })
      return { id, revision: revision + 1, live: target }
    })
    this.invalidate()
    return result
  }
}
