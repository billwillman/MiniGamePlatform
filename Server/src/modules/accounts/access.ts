import type { Context } from 'hono'
import { getCookie } from 'hono/cookie'
import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import type { OperatorAccess } from '../publishing/access'
import type { Accounts } from './accounts'
import { Problem } from '../publishing/problem'

export class Access {
  private readonly creators = new WeakMap<Context, string>()
  constructor(
    private db: Database,
    private accounts: Accounts,
    private operators: OperatorAccess,
  ) {}
  async actor(c: Context): Promise<string> {
    const port = new URL(c.req.url).port
    const current = await this.accounts.user(getCookie(c, 'flipplay_' + port) ?? '')
    const expected = c.req.header('x-player')
    if (expected !== undefined && expected !== (current?.id ?? 'guest'))
      throw new Problem('登录状态已变化，请刷新页面', 401)
    return current?.id ?? ''
  }
  async requirePlayer(c: Context) {
    const id = await this.actor(c)
    if (!id) throw new Problem('请先登录', 401)
    return id
  }
  async requireCreator(c: Context) {
    const cached = this.creators.get(c)
    if (cached) return cached
    const token = getCookie(c, 'flipplay_' + new URL(c.req.url).port)
    const current = token && (await this.accounts.user(token, true))
    const expected = c.req.header('x-player')
    if (!current || (expected !== undefined && expected !== current.id))
      throw new Problem('请使用已通过审核的创作者账号登录', 401)
    this.creators.set(c, current.id)
    return current.id
  }
  async requireOwner(c: Context, gameId: string) {
    const id = await this.requireCreator(c)
    if (
      !(await this.db.execute(sql`select 1 from game_owners where owner=${id} and game=${gameId}`)).rows
        .length
    )
      throw new Problem('仅作品所属创作者可操作', 403)
    return id
  }
  async requireOperator(c: Context) {
    return this.operators.check(c.req.header('authorization')).id
  }
}
