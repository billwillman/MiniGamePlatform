import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import { Problem } from '../publishing/problem'
import { issueSession } from './accounts'
import { checkPlayerName } from './reserved-name'

function address(value: unknown) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (email.length > 254 || !/^[^\s@\0]+@[^\s@\0]+\.[^\s@\0]+$/.test(email))
    throw new Problem('请输入有效的测试邮箱', 400)
  return email
}

export function derive(password: unknown, salt: string) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128 || !password.trim())
    throw new Problem('内测密码需要 12 至 128 个字符', 400)
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      Buffer.from(salt, 'hex'),
      32,
      { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 },
      (err, result) => (err ? reject(err) : resolve(result)),
    ),
  )
}

// One instance shared by both staging sites. Bound CPU/memory before entering the worker pool.
export class StagingPasswords {
  private active = 0
  private attempts = new Map<string, number>()
  private total = 0
  private until = 0
  constructor(private db: Database) {}

  async needsPassword(owner: string) {
    const result = await this.db.execute(sql`SELECT 1 FROM staging_passwords WHERE owner=${owner}`)
    return !result.rows.length
  }

  async authenticate(
    action: 'login' | 'register' | 'setup',
    name: unknown,
    password: unknown,
    old: string,
    current?: string,
    creator = false,
  ) {
    if (creator && action !== 'login') throw new Problem('请在玩家站管理账号', 403)
    if (action === 'register' && typeof name === 'string') checkPlayerName(name)
    const email = address(name)
    const now = Date.now()
    if (now >= this.until) {
      this.until = now + 60000
      this.total = 0
      this.attempts.clear()
    }
    const count = this.attempts.get(email) ?? 0
    if (count >= 10 || this.total >= 60) throw new Problem('尝试过于频繁，请稍后再试', 429)
    if (this.active >= 2) throw new Problem('内测登录繁忙，请稍后重试', 503)
    this.attempts.set(email, count + 1)
    this.total++
    this.active++
    try {
      if (action === 'login') return await this.login(email, password, old, creator)
      const salt = randomBytes(16).toString('hex')
      const derived = (await derive(password, salt)).toString('hex')
      return await this.db.transaction(async (tx) => {
        const owner = current ?? randomUUID()
        if (action === 'register') {
          const created = await tx.execute(sql`
            INSERT INTO players(id,email,name) VALUES(${owner},${email},${'玩家 ' + owner.slice(0, 6).toUpperCase()})
            ON CONFLICT(email) DO NOTHING RETURNING id`)
          if (!created.rows.length)
            throw new Problem('邮箱已注册，请登录。旧账号请在原设备设置内测密码或联系管理员。', 409)
        } else {
          const match = await tx.execute(
            sql`SELECT id FROM players WHERE id=${owner} AND email=${email} FOR UPDATE`,
          )
          if (!current || !match.rows.length) throw new Problem('请使用当前账号设置密码', 403)
        }
        const saved = await tx.execute(sql`
          INSERT INTO staging_passwords(owner,salt,derived) VALUES(${owner},${salt},${derived})
          ON CONFLICT(owner) DO NOTHING RETURNING owner`)
        if (!saved.rows.length) throw new Problem('已设置内测密码，请直接登录', 409)
        return issueSession(tx, owner, old)
      })
    } finally {
      this.active--
    }
  }

  private async login(email: string, password: unknown, old: string, creator: boolean) {
    const {
      rows: [stored],
    } = await this.db.execute<{ owner: string; salt: string; derived: string }>(sql`
      SELECT owner,salt,derived FROM players JOIN staging_passwords ON owner=players.id WHERE email=${email}`)
    // Keep the KDF outside the connection and transaction, including for unknown accounts.
    const candidate = await derive(password, stored?.salt ?? randomBytes(16).toString('hex'))
    if (!stored || !timingSafeEqual(candidate, Buffer.from(stored.derived, 'hex')))
      throw new Problem('邮箱或内测密码不正确', 401)
    return this.db.transaction(async (tx) => {
      const valid = await tx.execute(sql`
        SELECT 1 FROM staging_passwords WHERE owner=${stored.owner} AND salt=${stored.salt} FOR SHARE`)
      if (!valid.rows.length) throw new Problem('密码已更新，请重新登录', 401)
      return issueSession(tx, stored.owner, old, creator)
    })
  }

  // Container console only. Never accept a reset from a browser or an email alone.
  async resetFromStdin() {
    if (process.stdin.isTTY) throw Error('Invalid reset input')
    let data = ''
    process.stdin.setEncoding('utf8')
    for await (const part of process.stdin) {
      data += part
      if (data.length > 1024) throw Error('Invalid reset input')
    }
    const [name, password, ...extra] = data.replace(/\r?\n$/, '').split(/\r?\n/)
    if (extra.length) throw Error('Invalid reset input')
    const email = address(name)
    const salt = randomBytes(16).toString('hex')
    const derived = (await derive(password, salt)).toString('hex')
    await this.db.transaction(async (tx) => {
      const {
        rows: [player],
      } = await tx.execute<{ id: string }>(sql`SELECT id FROM players WHERE email=${email} FOR UPDATE`)
      if (!player) throw Error('Invalid test account')
      await tx.execute(sql`
        INSERT INTO staging_passwords(owner,salt,derived) VALUES(${player.id},${salt},${derived})
        ON CONFLICT(owner) DO UPDATE SET salt=excluded.salt,derived=excluded.derived`)
      await tx.execute(sql`DELETE FROM player_sessions WHERE owner=${player.id}`)
    })
  }
}
