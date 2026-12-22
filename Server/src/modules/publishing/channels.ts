import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import type { FileIndex } from '../../../db/schema/publishing'
import {
  audienceRatings,
  contentLabels,
  isId,
  type ChannelDecision,
  type CreatorProject,
  type CreatorVersion,
  type GameMetadata,
  type ChannelRelease,
  type VersionDiff,
} from '@mini/contracts'
import type { Publishing } from './service'
import { Problem } from './problem'
import { applyReview } from './rounds'
import { firstScreenQuality } from './trial-quality.mjs'

const invalid = () => new Problem('请核对作品、版本和操作信息', 400)
const missing = () => new Problem('此版本不可用', 404)
const changed = () => new Problem('版本或审核状态已变化，请刷新后重试', 409)
const snapshotOk = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const ownerActions = ['community', 'withdraw', 'submit', 'cancel', 'metadata']
const operatorActions = ['approve', 'reject', 'unlist', 'rollback', 'block', 'restore']
const defaults: GameMetadata = { cover: 'cover.png', trailer: '', description: '', notes: '' }
const metadata = sql`(${JSON.stringify(defaults)}::jsonb || coalesce(d.metadata,'{}'::jsonb)) AS metadata`
const fields = sql`v.manifest,v.snapshot,v.number,v.bytes,v.created,${metadata}`
const pageSize = 24
function clean(value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) throw invalid()
  return value.trim()
}
function readMetadata(value: GameMetadata, files: FileIndex): GameMetadata {
  if (!value || typeof value !== 'object') throw invalid()
  const cover = clean(value.cover, 180) || 'cover.png',
    trailer = clean(value.trailer, 180)
  if (
    !Object.hasOwn(files, cover) ||
    !/\.(png|jpg|jpeg|webp)$/i.test(cover) ||
    (trailer && (!Object.hasOwn(files, trailer) || !/\.(mp4|webm)$/i.test(trailer)))
  )
    throw new Problem('请选择当前 ZIP 中的图片和预告片')
  const result: GameMetadata = {
    cover,
    trailer,
    description: clean(value.description, 600),
    notes: clean(value.notes, 300),
  }
  if (import.meta.env.VITE_P39 === '1') {
    if (value.rating !== undefined) {
      if (!audienceRatings.includes(value.rating)) throw invalid()
      result.rating = value.rating
    }
    if (value.labels !== undefined) {
      if (
        !Array.isArray(value.labels) ||
        value.labels.length > contentLabels.length ||
        value.labels.some((k) => !contentLabels.includes(k))
      )
        throw invalid()
      result.labels = [...new Set(value.labels)]
    }
    if (value.translations !== undefined) {
      if (
        !value.translations ||
        Array.isArray(value.translations) ||
        typeof value.translations !== 'object' ||
        Object.keys(value.translations).some((k) => !['ja', 'en'].includes(k))
      )
        throw invalid()
      result.translations = {}
      for (const lang of ['ja', 'en'] as const) {
        const t = value.translations[lang]
        if (t)
          result.translations[lang] = {
            description: clean(t.description, 400),
            notes: clean(t.notes, 180),
          }
      }
    }
  }
  return result
}
type InternalDecision = Omit<ChannelDecision, 'action'> & {
  action: ChannelDecision['action'] | 'metadata'
  metadata: GameMetadata
}
type Row = {
  owner: string
  revision: number
  live: string | null
  community: string | null
  pending: string | null
  blocked: boolean
  approved: boolean
  published: boolean
  files: FileIndex
}

export class Channels {
  constructor(
    private db: Database,
    private service: Publishing,
  ) {
    service.enableChannels()
  }

  async index(owner: string, after: string, sorted = false) {
    const [rank, id] = sorted ? (after || '1000.').split('.') : ['', after]
    if ((after && !isId(id)) || (sorted && after && !/^\d{1,3}\.[a-z0-9-]{1,64}$/.test(after)))
      throw invalid()
    const { rows } = await this.db.execute<{ id: string; title: string; rank?: number }>(sql`
      SELECT o.game AS id, v.manifest->>'title' AS title
      ${import.meta.env.VITE_P39 === '1' ? sql`,o.display_rank AS rank` : sql.empty()}
      FROM game_owners o JOIN LATERAL (SELECT manifest FROM versions WHERE game=o.game ORDER BY number DESC LIMIT 1) v ON true
      WHERE o.owner=${owner} AND ${sorted ? sql`(o.display_rank<${Number(rank)} OR (o.display_rank=${Number(rank)} AND o.game>${id})) ORDER BY o.display_rank DESC,o.game` : sql`o.game>${after} ORDER BY o.game`} LIMIT ${pageSize + 1}`)
    return {
      games: rows.slice(0, pageSize),
      next:
        rows.length > pageSize
          ? (sorted ? rows[pageSize - 1].rank + '.' : '') + rows[pageSize - 1].id
          : null,
    }
  }

  async project(id: string, owner: string, before: number): Promise<CreatorProject> {
    if (!isId(id) || !Number.isInteger(before) || before < 1 || before > 2147483647) throw invalid()
    const { rows } = await this.db.execute<
      CreatorVersion & Omit<Row, 'files' | 'approved' | 'published' | 'owner'>
    >(sql`
      SELECT g.live,g.revision,c.community,c.pending,c.blocked,${fields},v.approved,
        ${
          import.meta.env.VITE_P50 === '1'
            ? sql`(SELECT json_build_object('source',j.source,'engine',j.engine,'state',j.state,'reason',j.reason,
          'baseline',j.baseline,'optimized',j.optimized,'parts',j.parts,'result',j.result,'number',r.number)
          FROM engine_jobs j LEFT JOIN versions r ON r.snapshot=j.result
          WHERE j.source=v.snapshot OR j.result=v.snapshot LIMIT 1) AS optimization,`
            : sql.empty()
        }
        coalesce(d.published,false) published,coalesce(d.rejection,'') rejection
      FROM game_owners o JOIN games g ON g.id=o.game JOIN game_channels c ON c.game=g.id
      JOIN versions v ON v.game=g.id LEFT JOIN version_details d ON d.snapshot=v.snapshot
      WHERE o.game=${id} AND o.owner=${owner} AND v.number<${before}
      ORDER BY v.number DESC LIMIT ${pageSize + 1}`)
    if (!rows.length) throw missing()
    const { live, revision, community, pending, blocked } = rows[0]
    const versions = rows
      .slice(0, pageSize)
      .map(
        ({
          manifest,
          snapshot,
          bytes,
          created,
          number,
          approved,
          metadata,
          published,
          rejection,
          optimization,
        }) => ({
          ...(optimization ? { optimization } : {}),
          manifest,
          snapshot,
          bytes,
          created,
          number,
          approved,
          metadata,
          published,
          rejection,
        }),
      )
    return {
      id,
      revision,
      live,
      channels: { community, pending, blocked },
      versions,
      more: rows.length > pageSize,
    }
  }

  async compare(id: string, from: unknown, to: unknown): Promise<VersionDiff> {
    if (!isId(id) || !snapshotOk(from) || !snapshotOk(to) || from === to) throw invalid()
    const { rows } = await this.db.execute<ChannelRelease & { files: FileIndex }>(sql`
      SELECT ${fields},v.files FROM versions v LEFT JOIN version_details d ON d.snapshot=v.snapshot
      WHERE v.game=${id} AND v.snapshot IN (${from},${to})`)
    const a = rows.find((v) => v.snapshot === from),
      b = rows.find((v) => v.snapshot === to)
    if (!a || !b) throw missing()
    const keys = (obj: object) => Object.keys(obj).sort()
    const lhs: Record<string, unknown> = { ...a.manifest, ...a.metadata },
      rhs: Record<string, unknown> = { ...b.manifest, ...b.metadata }
    return {
      from: a.number,
      to: b.number,
      byteDelta: b.bytes - a.bytes,
      added: keys(b.files).filter((k) => !Object.hasOwn(a.files, k)),
      removed: keys(a.files).filter((k) => !Object.hasOwn(b.files, k)),
      changed: keys(a.files).filter(
        (k) => Object.hasOwn(b.files, k) && a.files[k].hash !== b.files[k].hash,
      ),
      fields: keys({ ...lhs, ...rhs }).filter((k) => JSON.stringify(lhs[k]) !== JSON.stringify(rhs[k])),
    }
  }

  async details(id: string, snapshot: string) {
    if (!isId(id) || !snapshotOk(snapshot)) throw missing()
    const {
      rows: [data],
    } = await this.db.execute<ChannelRelease>(sql`
      SELECT ${fields} FROM versions v JOIN game_channels c ON c.game=v.game
      LEFT JOIN version_details d ON d.snapshot=v.snapshot WHERE v.game=${id} AND v.snapshot=${snapshot}`)
    if (!data) throw missing()
    const { rows: events } = await this.db.execute(sql`
      SELECT revision,action,snapshot,actor,reason,created FROM channel_events
      WHERE game=${id} ORDER BY revision DESC LIMIT 20`)
    return { ...data, events }
  }

  async release(id: string, channel: string): Promise<ChannelRelease> {
    if (!isId(id) || !['community', 'recommended'].includes(channel)) throw missing()
    const publicCopy = channel === 'community'
    const {
      rows: [release],
    } = await this.db.execute<ChannelRelease>(sql`
      SELECT ${fields} FROM games g LEFT JOIN game_channels c ON c.game=g.id
      JOIN versions v ON v.game=g.id AND v.snapshot=${publicCopy ? sql`c.community` : sql`g.live`}
      LEFT JOIN version_details d ON v.snapshot=d.snapshot
      WHERE g.id=${id} AND NOT coalesce(c.blocked,false) AND ${publicCopy ? sql`d.published` : sql`v.approved`}`)
    if (!release) throw missing()
    return release
  }

  private reads = new Map<string, Promise<{ files: FileIndex; approved: boolean }>>()
  community(id: string, snapshot: string) {
    if (!isId(id) || !snapshotOk(snapshot)) throw missing()
    const key = id + '/' + snapshot
    const active = this.reads.get(key)
    if (active) return active
    const load = this.readCommunity(id, snapshot).finally(() => {
      if (this.reads.get(key) === load) this.reads.delete(key)
    })
    this.reads.set(key, load)
    return load
  }

  private async readCommunity(id: string, snapshot: string) {
    const {
      rows: [record],
    } = await this.db.execute<{ files: FileIndex }>(sql`
      SELECT v.files FROM game_channels c JOIN versions v ON v.snapshot=c.community AND v.game=c.game
      JOIN version_details d ON d.snapshot=v.snapshot
      WHERE c.game=${id} AND c.community=${snapshot} AND d.published AND NOT c.blocked`)
    if (!record) throw missing()
    // "approved" here selects the immutable released blob store. It is never
    // written to versions.approved by community publication.
    return { files: record.files, approved: true }
  }

  async change(id: string, actor: string, operator: boolean, body: unknown) {
    const cmd = body as InternalDecision
    if (
      !cmd ||
      !isId(id) ||
      !snapshotOk(cmd.snapshot) ||
      !Number.isSafeInteger(cmd.revision) ||
      !(operator ? operatorActions : ownerActions).includes(cmd.action)
    )
      throw invalid()
    const { action, snapshot, revision } = cmd
    const reason = clean(cmd.reason ?? '', 300)
    if (['reject', 'block'].includes(action) && !reason) throw new Problem('请填写原因', 400)

    // The route has already checked ownership. Copy content-addressed bytes
    // before acquiring the game lock. An aborted copy never changes visibility.
    if (action === 'community') await this.service.promote(id, snapshot)
    const result = await this.db.transaction(async (tx) => {
      const {
        rows: [record],
      } = await tx.execute<Row>(sql`
        SELECT o.owner,g.live,g.revision,c.community,c.pending,c.blocked,v.files,v.approved,coalesce(d.published,false) AS published
        FROM games g JOIN game_owners o ON o.game=g.id JOIN game_channels c ON c.game=g.id
        JOIN versions v ON v.game=g.id LEFT JOIN version_details d ON d.snapshot=v.snapshot
        WHERE g.id=${id} AND v.snapshot=${snapshot} FOR UPDATE OF g,c`)
      if (!record) throw missing()
      if (!operator && actor !== record.owner) throw new Problem('需要作品所有者权限', 403)
      if (
        (!operator || action === 'approve' || action === 'rollback') &&
        !(
          await tx.execute(
            sql`SELECT owner FROM creator_profiles WHERE owner=${record.owner} AND status='active' FOR SHARE`,
          )
        ).rows.length
      )
        throw new Problem('创作者权限已变更', 403)
      if (record.revision !== revision || (record.blocked && action !== 'restore')) throw changed()
      const recommending =
        import.meta.env.VITE_P39 === '1' && ['submit', 'approve', 'rollback'].includes(action)
      if (
        recommending ||
        (import.meta.env.VITE_NEXT === '1' && ['community', 'approve', 'rollback'].includes(action))
      ) {
        const probe = await tx.execute(
          sql`SELECT t.state, r.report->'bytes' AS bytes FROM studio_trials t
            LEFT JOIN studio_reports r USING (snapshot,generation)
            WHERE t.snapshot=${snapshot} FOR SHARE OF t`,
        )
        if (probe.rows[0]?.state !== 'pass')
          throw new Problem('请先通过版本试跑，在接入报告中查看详情', 409)
        if (recommending) {
          const quality = firstScreenQuality(probe.rows[0].bytes)
          if (quality === 'unknown') throw new Problem('本轮缺少有效首屏测量，请重新试跑', 409)
          if (quality === 'over')
            throw new Problem('首屏超过 4 MiB，可在社区发布，推荐前请精简首屏并复测', 409)
        }
        const media = await tx.execute(sql`SELECT 1 FROM version_details d WHERE d.snapshot=${snapshot}
          AND coalesce(d.metadata->>'trailer','')<>'' AND NOT EXISTS(SELECT FROM media_reviews m WHERE
          m.snapshot=d.snapshot AND m.trailer=d.metadata->>'trailer' AND m.approved)`)
        if (media.rows.length) throw new Problem('预告片尚未审核通过，请先送审或移除', 409)
      }
      let { live, community, pending, blocked } = record
      if (import.meta.env.VITE_P39 === '1')
        await applyReview(tx, id, snapshot, action, revision + 1, actor, cmd.issues)
      switch (action) {
        case 'metadata': {
          if (record.published || record.approved)
            throw new Problem('已公开版本的资料已锁定，请上传新版本', 409)
          const data = readMetadata(cmd.metadata, record.files)
          if (import.meta.env.VITE_NEXT === '1')
            await tx.execute(
              sql`DELETE FROM media_reviews WHERE snapshot=${snapshot} AND trailer<>${data.trailer}`,
            )
          await tx.execute(sql`INSERT INTO version_details(snapshot,metadata) VALUES(${snapshot},${JSON.stringify(data)}::jsonb)
            ON CONFLICT(snapshot) DO UPDATE SET metadata=excluded.metadata`)
          break
        }
        case 'community':
          if (community === snapshot) throw changed()
          community = snapshot
          await tx.execute(sql`INSERT INTO version_details(snapshot,published) VALUES(${snapshot},true)
            ON CONFLICT(snapshot) DO UPDATE SET published=true`)
          break
        case 'withdraw':
          if (community !== snapshot) throw changed()
          community = null
          if (pending === snapshot) pending = null
          break
        case 'submit':
          if (community !== snapshot || live === snapshot || pending) throw changed()
          pending = snapshot
          await tx.execute(sql`UPDATE version_details SET rejection='' WHERE snapshot=${snapshot}`)
          break
        case 'cancel':
          if (pending !== snapshot) throw changed()
          pending = null
          break
        case 'approve':
          if (pending !== snapshot || !record.published || live === snapshot) throw changed()
          await tx.execute(sql`UPDATE versions SET approved=true WHERE snapshot=${snapshot}`)
          live = snapshot
          pending = null
          break
        case 'reject':
          if (pending !== snapshot) throw changed()
          await tx.execute(
            sql`UPDATE version_details SET rejection=${reason} WHERE snapshot=${snapshot}`,
          )
          pending = null
          break
        case 'unlist':
          if (live !== snapshot) throw changed()
          live = null
          break
        case 'rollback':
          if (!live || live === snapshot || !record.approved) throw changed()
          live = snapshot
          if (pending === snapshot) pending = null
          break
        case 'block':
          blocked = true
          community = null
          pending = null
          live = null
          break
        case 'restore':
          if (!blocked) throw changed()
          blocked = false
          break
        default:
          throw invalid()
      }
      await tx.execute(
        sql`UPDATE game_channels SET community=${community},pending=${pending},blocked=${blocked} WHERE game=${id}`,
      )
      await tx.execute(sql`UPDATE games SET revision=revision+1,live=${live} WHERE id=${id}`)
      await tx.execute(sql`INSERT INTO channel_events(game,revision,actor,action,snapshot,reason)
        VALUES(${id},${revision + 1},${actor},${action},${snapshot},${reason})`)
      await tx.execute(sql`INSERT INTO changes(game,revision,action,previous,target,created)
        VALUES(${id},${revision + 1},${action},${record.live},${live},${new Date().toISOString()})`)
      return { id, revision: revision + 1, live, community, pending, blocked }
    })
    this.reads.clear()
    this.service.invalidate()
    return result
  }
}
