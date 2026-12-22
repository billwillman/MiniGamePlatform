import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { Problem } from '../publishing/problem'
import { derive } from './staging-passwords'

// Compiled only into the isolated staging server. No player row can grant this role.
const salt = '81c7d86949fcd6425280687ef6be61cf'
const verifier = Buffer.from('9bba23dd89fb4b9c919ea2d543cdfe4756c028857eb42d3f698e30e2e0ad7d73', 'hex')
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const prefix = 'Bearer adm_'

export class StagingAdmin {
  private sessions = new Map<string, number>()
  private attempts = 0
  private until = 0
  private busy = false

  async login(username: unknown, password: unknown) {
    const now = Date.now()
    if (now >= this.until) {
      this.until = now + 60000
      this.attempts = 0
    }
    if (this.busy || this.attempts >= 10) throw new Problem('登录过于频繁，请稍后再试', 429)
    this.attempts++
    const invalid = () => new Problem('管理员账号或密码不正确', 401)
    if (
      typeof password !== 'string' ||
      password.length < 12 ||
      password.length > 128 ||
      !password.trim()
    )
      throw invalid()
    this.busy = true
    try {
      const candidate = await derive(password, salt)
      if (!timingSafeEqual(candidate, verifier) || username !== 'admin') throw invalid()
      const id = randomBytes(32).toString('hex')
      for (const [key, expires] of this.sessions) if (expires <= now) this.sessions.delete(key)
      if (this.sessions.size >= 16) this.sessions.delete(this.sessions.keys().next().value!)
      this.sessions.set(digest(id), now + 8 * 3600000)
      return 'adm_' + id
    } finally {
      this.busy = false
    }
  }

  authorized(header?: string) {
    if (!header?.startsWith(prefix)) return false
    const key = digest(header.slice(prefix.length))
    if ((this.sessions.get(key) ?? 0) > Date.now()) return true
    this.sessions.delete(key)
    throw new Problem('登录已过期，请重新登录', 401)
  }

  logout(header?: string) {
    if (header?.startsWith(prefix)) this.sessions.delete(digest(header.slice(prefix.length)))
  }
}
