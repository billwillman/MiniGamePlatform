import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import { catalogPageSize, catalogQueryLength, isId, type Catalog, type Release } from '@mini/contracts'
import { Problem } from '../publishing/problem'
import { digest } from '../publishing/archive'

type Query = { q?: string; cursor?: string; ids?: string; limit?: string }
type Page = { text: string; etag: string; bytes: number }
const stale = () => new Problem('游戏库已更新，请重新加载', 409)

export class Directory {
  private cache = new Map<string, Page>()
  private pending = new Map<string, Promise<Page>>()
  private reading?: Promise<string>
  private bytes = 0
  constructor(
    private db: Database,
    private graphics = false,
    private recent = false,
    private challenge = false,
    private career = false,
    private shared = false,
  ) {}

  // One inexpensive database read per overlapping group. Never serve a cached
  // page without comparing the persisted publication revision first.
  private generation() {
    if (this.reading) return this.reading
    const task = this.readRevision().finally(() => {
      if (this.reading === task) this.reading = undefined
    })
    this.reading = task
    return task
  }
  private async readRevision() {
    const result = await this.db.execute<{ revision: string }>(
      sql`SELECT revision::text FROM directory_state WHERE singleton`,
    )
    return result.rows[0].revision
  }
  invalidate() {
    this.reading = undefined
    this.cache.clear()
    this.bytes = 0
  }
  async get(input: Query, index: boolean) {
    const query = (input.q ?? '').trim().toLowerCase()
    const limit = Number(input.limit ?? catalogPageSize)
    if (
      query.length > catalogQueryLength ||
      /[\x00-\x1f]/.test(query) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > catalogPageSize
    )
      throw new Problem('无效的搜索词或页大小', 400)
    const ids = input.ids?.split(',')
    if (
      ids &&
      (ids.length > catalogPageSize ||
        ids.some((id) => !isId(id)) ||
        new Set(ids).size !== ids.length ||
        input.cursor !== undefined ||
        input.q !== undefined ||
        input.limit !== undefined)
    )
      throw new Problem('请检查游戏 ID', 400)
    const signature = digest(JSON.stringify([query, limit])).slice(0, 16)
    const cursor = input.cursor?.match(/^(\d{1,20})\.(\d{1,10})\.([a-f0-9]{16})$/)
    if (
      input.cursor !== undefined &&
      (!cursor || cursor[3] !== signature || Number(cursor[2]) > 2147483647)
    )
      throw new Problem('分页参数无效', 400)
    const revision = await this.generation()
    if (cursor && cursor[1] !== revision) throw stale()
    const after = Number(cursor?.[2] ?? 0)
    const key = JSON.stringify([revision, index, query, limit, after, ids])
    const hit = this.cache.get(key)
    if (hit) {
      this.cache.delete(key)
      this.cache.set(key, hit)
      return { page: hit, source: 'hit' }
    }
    const pending = this.pending.get(key)
    if (pending) return { page: await pending, source: 'shared' }
    let source = 'query'
    const build = () => this.build(index, revision, signature, query, limit, after, ids)
    const task = (
      this.shared && !ids && !query && !after && limit === catalogPageSize
        ? this.landingPage(index, revision, build, () => {
            source = 'shared-db'
          })
        : build()
    )
      .then((page) => {
        if (!ids) {
          while (
            this.cache.size >= 128 ||
            (this.bytes + page.bytes > 2 * 1024 * 1024 && this.cache.size)
          ) {
            const oldest = this.cache.keys().next().value!
            this.bytes -= this.cache.get(oldest)!.bytes
            this.cache.delete(oldest)
          }
          if (page.bytes <= 2 * 1024 * 1024) {
            this.bytes += page.bytes
            this.cache.set(key, page)
          }
        }
        return page
      })
      .finally(() => this.pending.delete(key))
    this.pending.set(key, task)
    return { page: await task, source }
  }
  // Exactly two shared slots per schema. Every read is revision-scoped, also after failover.
  private async landingPage(
    index: boolean,
    revision: string,
    build: () => Promise<Page>,
    hit: () => void,
  ) {
    const slot = index ? 'v1:index' : 'v1:catalog'
    const cached = await this.db
      .execute<{
        payload: string
      }>(sql`SELECT payload FROM catalog_shared WHERE slot=${slot} AND revision=${revision}`)
      .catch(() => undefined)
    const text = cached?.rows[0]?.payload
    if (text) {
      hit()
      return { text, bytes: Buffer.byteLength(text), etag: '"' + digest(text) + '"' }
    }
    const page = await build()
    if (page.bytes <= 2 * 1024 * 1024)
      await this.db
        .execute(
          sql`
      INSERT INTO catalog_shared(slot,revision,payload) VALUES(${slot},${revision},${page.text})
      ON CONFLICT(slot) DO UPDATE SET revision=EXCLUDED.revision,payload=EXCLUDED.payload
      WHERE catalog_shared.revision<EXCLUDED.revision`,
        )
        .catch(() => undefined)
    return page
  }

  private async build(
    index: boolean,
    revision: string,
    signature: string,
    query: string,
    limit: number,
    after: number,
    ids?: string[],
  ) {
    // Treat %, _ and the escape character as ordinary search text.
    const term = '%' + query.replace(/[!%_]/g, '!$&') + '%'
    const filter = ids
      ? sql`d.id IN (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : sql`d.position > ${after} ${query ? sql`AND d.searchable LIKE ${term} ESCAPE '!'` : sql``}`
    const result = await this.db.execute<Release & { position: number }>(sql`
      SELECT d.position,d.snapshot,v.manifest,v.number,v.bytes,v.created
      FROM directory_cards d JOIN versions v ON v.snapshot=d.snapshot
      WHERE ${filter} ORDER BY d.position LIMIT ${limit + 1}`)
    if ((await this.readRevision()) !== revision) throw stale()
    const rows = result.rows
    const next = rows.length > limit ? [revision, rows[limit - 1].position, signature].join('.') : null
    const games = rows.slice(0, limit).map(({ manifest, snapshot, number, bytes, created }) => ({
      manifest,
      snapshot,
      number,
      bytes,
      created,
    }))
    const data: Catalog = index
      ? {
          version: 1,
          games,
          playerApi: 2,
          delivery: 1,
          ...(this.career ? { career: 1 as const } : {}),
          ...(this.challenge ? { challenge: 1 as const } : {}),
          ...(this.recent ? { recent: 1 as const } : {}),
          ...(this.graphics ? { graphics: 1 as const } : {}),
          directory: { revision, next },
        }
      : { version: 1, games, ...(next ? { directory: { revision, next } } : {}) }
    const text = JSON.stringify(data)
    return { text, etag: '"' + digest(text) + '"', bytes: Buffer.byteLength(text) }
  }
}
