import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { testInfo } from './playtests'
import { Problem } from './problem'
import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import type { StagingAdmin } from '../accounts/staging-admin'
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
type Staff = { id: string; role: 'operator' | 'reviewer' | 'moderator' | 'analyst'; key: string }
export class OperatorAccess {
  private staff: Staff[]
  private grants = new Map<string, { id: string; snapshot: string; expires: number }>()
  constructor(
    key: string,
    private db?: Database,
    extra?: string,
    readonly stagingAdmin?: StagingAdmin,
  ) {
    this.staff = [{ id: 'operator', role: 'operator', key }]
    if (extra) {
      const people = JSON.parse(extra)
      if (!Array.isArray(people) || people.length > 64) throw Error('Invalid staff config')
      for (const person of people) {
        if (
          !person ||
          !['reviewer', 'moderator', 'analyst'].includes(person.role) ||
          typeof person.id !== 'string' ||
          !/^[a-z0-9_-]{3,48}$/.test(person.id) ||
          typeof person.key !== 'string' ||
          !/^[a-f0-9]{64}$/.test(person.key) ||
          this.staff.some((item) => item.key === person.key || item.id === person.id)
        )
          throw Error('Invalid staff config')
        this.staff.push(person)
      }
    }
  }
  check(header?: string) {
    if (import.meta.env.VITE_IP_STAGING === '1' && this.stagingAdmin?.authorized(header))
      return { id: 'admin', role: 'operator' as const }
    const value = Buffer.from(header ?? '')
    for (const { id, role, key } of this.staff) {
      const expected = Buffer.from('Bearer ' + key)
      if (value.length === expected.length && timingSafeEqual(value, expected)) return { id, role }
    }
    throw new Problem('管理密钥无效，请重新解锁', 401)
  }
  allowed(role: Staff['role'], method: string, path: string) {
    if (role === 'operator') return true
    if (path.includes('%')) return false
    if (method === 'GET') {
      if (
        [
          '/games',
          '/status',
          '/staff',
          '/operations/analysis',
          ...(import.meta.env.VITE_P50 === '1' && role === 'analyst' ? ['/review/insights'] : []),
          '/operations/social/experience',
          '/operations/social/retention',
        ].includes(path)
      )
        return true
      if (role === 'reviewer') return path.startsWith('/review/')
      return (
        role === 'moderator' &&
        (path === '/operations/overview' || /^\/operations\/(social|wishes)(\/|$)/.test(path))
      )
    }
    if (method !== 'POST') return false
    if (role === 'reviewer')
      return (
        (import.meta.env.VITE_P50 === '1' && /^\/review\/video\/[a-f0-9-]{36}$/.test(path)) ||
        /^\/review\/[\w-]+\/(decision|[a-f0-9]{64}\/(retest|media|rounds))$/.test(path) ||
        /^\/games\/[\w-]+\/[a-f0-9]{64}\/preview$/.test(path)
      )
    return role === 'moderator' && /^\/operations\/(social|wishes|comments)\//.test(path)
  }
  async record(actor: Pick<Staff, 'id' | 'role'>, path: string, status: number) {
    await this.db!.execute(
      sql`INSERT INTO staff_events(actor,role,path,status) VALUES(${actor.id},${actor.role},${path.slice(0, 240)},${status})`,
    )
  }
  async audit() {
    return (
      await this.db!.execute(
        sql`SELECT id,actor,role,path,status,created FROM staff_events ORDER BY id DESC LIMIT 60`,
      )
    ).rows
  }
  async grant(id: string, snapshot: string) {
    if (this.db) {
      const token = randomUUID()
      await this.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(90801)`)
        const saved = await tx.execute(sql`INSERT INTO preview_grants(digest,game,snapshot)
          SELECT ${digest(token)},${id},${snapshot} WHERE (SELECT count(*) FROM preview_grants WHERE expires>now())<256 RETURNING game`)
        if (!saved.rows.length) throw new Problem('预览过多，请稍后再试', 429)
      })
      return token
    }
    const now = Date.now()
    for (const [token, item] of this.grants) if (item.expires <= now) this.grants.delete(token)
    if (this.grants.size >= 256) throw new Problem('预览过多，请稍后再试', 429)
    const token = randomUUID()
    this.grants.set(token, { id, snapshot, expires: now + 300000 })
    return token
  }
  async preview(token: string) {
    if (this.db && import.meta.env.VITE_P50 === '1' && token.startsWith('test-'))
      return testInfo(this.db, token.slice(5))
    if (!token) throw new Problem('预览已失效，请重新打开', 404)
    if (this.db) {
      const { rows } = await this.db.execute<{ id: string; snapshot: string }>(
        sql`SELECT game AS id,snapshot FROM preview_grants WHERE digest=${digest(token)} AND expires>now()`,
      )
      if (!rows.length) throw new Problem('预览已失效，请重新打开', 404)
      return rows[0]
    }
    const item = this.grants.get(token)
    if (!item || item.expires <= Date.now()) throw new Problem('预览已失效，请重新打开', 404)
    return item
  }
}
