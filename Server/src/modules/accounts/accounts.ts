import { randomBytes, randomInt, randomUUID, createHash } from 'node:crypto'
import { eq, sql, gt, and } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import type { Identity, LoginChallenge, Player } from '@mini/contracts'
import { sessions, players, reactions } from '../../../db/schema/player'
import type { MailDelivery } from '../../infrastructure/local-mail'
import { Problem } from '../publishing/problem'
const hash = (input: string) => createHash('sha256').update(input).digest('hex')
export const ttl = 7 * 86400

// Rotate only this browser's session. Other devices stay signed in.
export async function issueSession(tx: Pick<Database, 'delete' | 'insert'>, owner: string, old: string) {
  const token = randomBytes(32).toString('hex')
  await tx.delete(sessions).where(eq(sessions.digest, hash(old)))
  await tx.insert(sessions).values({
    digest: hash(token),
    owner,
    expires: new Date(Date.now() + ttl * 1000),
  })
  return token
}

export class Accounts {
  private deliveries: number[] = []
  constructor(
    private db: Database,
    private mail: MailDelivery | null,
  ) {}
  async request(value: unknown): Promise<LoginChallenge> {
    if (!this.mail) throw new Problem('邮箱验证码未启用', 404)
    const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
    if (
      email.length > 254 ||
      !/^\S+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.split('@').length !== 2 ||
      email.includes('\0')
    )
      throw new Problem('请输入有效邮箱', 400)
    const now = Date.now()
    if (!this.mail.delivery) {
      this.deliveries = this.deliveries.filter((t) => now - t < 60000)
      if (this.deliveries.length >= 20) throw new Problem('请求过于频繁，请稍后再试', 429)
      this.deliveries.push(now)
    }
    const code = String(randomInt(100000, 1000000)),
      id = randomUUID(),
      expires = now + 300000
    const result = await this.db.execute(sql`
    INSERT INTO login_challenges(id,email,digest,expires)
    VALUES(${id},${email},${hash(id + code)},now()+interval '5 minutes')
    ON CONFLICT(email) DO UPDATE SET id=excluded.id,digest=excluded.digest,issued=now(),expires=excluded.expires,attempts=0
    WHERE login_challenges.issued<=now()-interval '30 seconds' RETURNING id`)
    if (!result.rows.length) throw new Problem('验证码已生成，请在 30 秒后再试', 429)
    try {
      await this.mail.deliver(id, code, email)
    } catch (e) {
      await this.db.execute(sql`DELETE FROM login_challenges WHERE id=${id}`)
      throw e
    }
    const mail = this.mail
    if (mail.delivery !== 'email') setTimeout(() => void mail.remove(id), 300000).unref()
    return {
      id,
      file: this.mail.delivery === 'email' ? '' : id + '.txt',
      expires,
      delivery: this.mail.delivery,
    }
  }
  async login(id: unknown, code: unknown, old: string) {
    if (!this.mail) throw new Problem('邮箱验证码未启用', 404)
    if (
      typeof id !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(id) ||
      typeof code !== 'string' ||
      !/^\d{6}$/.test(code)
    )
      throw new Problem('请输入正确的验证码', 401)
    const token = await this.db.transaction(async (tx) => {
      const {
        rows: [item],
      } = await tx.execute<{ email: string; digest: string }>(sql`
        SELECT email,digest FROM login_challenges WHERE id=${id} AND expires>now() AND attempts<5 FOR UPDATE`)
      if (!item) return false
      if (item.digest !== hash(id + code)) {
        await tx.execute(sql`UPDATE login_challenges SET attempts=attempts+1 WHERE id=${id}`)
        return false
      }
      await tx.execute(sql`DELETE FROM login_challenges WHERE id=${id}`)
      const uid = randomUUID()
      await tx
        .insert(players)
        .values({ id: uid, email: item.email, name: '玩家 ' + uid.slice(0, 6).toUpperCase() })
        .onConflictDoNothing()
      const [player] = await tx.select().from(players).where(eq(players.email, item.email))

      return issueSession(tx, player.id, old)
    })
    if (!token) throw new Problem('验证码不正确或已过期', 401)
    await this.mail.remove(id)
    return token
  }
  logout(token: string) {
    return this.db.delete(sessions).where(eq(sessions.digest, hash(token)))
  }
  async user(token: string): Promise<Player | null> {
    if (!token) return null
    const [p] = await this.db
      .select({ player: players })
      .from(sessions)
      .innerJoin(players, eq(sessions.owner, players.id))
      .where(and(eq(sessions.digest, hash(token)), gt(sessions.expires, new Date())))
    return p?.player ?? null
  }
  async identity(token: string): Promise<Identity> {
    const player = await this.user(token)
    const favorites = player
      ? await this.db
          .select({ id: reactions.game })
          .from(reactions)
          .where(and(eq(reactions.owner, player.id), eq(reactions.kind, 'favorite')))
      : []
    return { player, favorites: favorites.map((g) => g.id) }
  }
}
