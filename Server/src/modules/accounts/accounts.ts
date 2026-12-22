import { randomBytes, randomInt, randomUUID, createHash } from 'node:crypto'
import { eq, sql, gt, and } from 'drizzle-orm'
import type { Database } from '../../infrastructure/database'
import type { Identity, LoginChallenge, Player } from '@mini/contracts'
import { sessions, players, reactions } from '../../../db/schema/player'
import type { MailDelivery } from '../../infrastructure/local-mail'
import { Problem } from '../publishing/problem'
const hash = (input: string) => createHash('sha256').update(input).digest('hex')
export const ttl = 7 * 86400
// Creator grants never match player sessions, including cookies from pre-isolation builds.
const sessionDigest = (token: string, creator: boolean) => (creator ? 'creator:' : '') + hash(token)

// Rotate only this browser's session. Other devices stay signed in.
export async function issueSession(
  tx: Pick<Database, 'delete' | 'insert' | 'execute'>,
  owner: string,
  old: string,
  creator = false,
) {
  if (creator) {
    // Serialize with approval/suspension so a late login cannot restore a revoked session.
    const { rows } = await tx.execute<{ status: string }>(
      sql`SELECT status FROM creator_profiles WHERE owner=${owner} FOR SHARE`,
    )
    const status = rows[0]?.status
    if (status === 'pending') throw new Problem('创作者申请审核中', 403)
    if (status === 'suspended') throw new Problem('创作者权限已暂停', 403)
    if (status === 'rejected') throw new Problem('上次申请未通过，可补充说明后重新提交。', 403)
    if (status !== 'active') throw new Problem('请先在玩家站申请成为创作者', 403)
  }
  const token = randomBytes(32).toString('hex')
  await tx.delete(sessions).where(eq(sessions.digest, sessionDigest(old, creator)))
  await tx.insert(sessions).values({
    digest: sessionDigest(token, creator),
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
  async login(id: unknown, code: unknown, old: string, creator = false) {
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
      if (!creator) {
        const uid = randomUUID()
        await tx
          .insert(players)
          .values({ id: uid, email: item.email, name: '玩家 ' + uid.slice(0, 6).toUpperCase() })
          .onConflictDoNothing()
      }
      const [player] = await tx.select().from(players).where(eq(players.email, item.email))
      if (!player) throw new Problem('请先在玩家站申请成为创作者', 403)
      return issueSession(tx, player.id, old, creator)
    })
    if (!token) throw new Problem('验证码不正确或已过期', 401)
    await this.mail.remove(id)
    return token
  }
  logout(token: string, creator = false) {
    return this.db.delete(sessions).where(eq(sessions.digest, sessionDigest(token, creator)))
  }
  async user(token: string, creator = false): Promise<Player | null> {
    if (!token) return null
    const [p] = await this.db
      .select({ player: players })
      .from(sessions)
      .innerJoin(players, eq(sessions.owner, players.id))
      .where(
        and(
          eq(sessions.digest, sessionDigest(token, creator)),
          gt(sessions.expires, new Date()),
          creator
            ? sql`EXISTS (SELECT 1 FROM creator_profiles cp WHERE cp.owner=${players.id} AND cp.status='active')`
            : undefined,
        ),
      )
    return p?.player ?? null
  }
  async identity(token: string, creator = false): Promise<Identity> {
    const player = await this.user(token, creator)
    if (creator) return { player, favorites: [] }
    const favorites = player
      ? await this.db
          .select({ id: reactions.game })
          .from(reactions)
          .where(and(eq(reactions.owner, player.id), eq(reactions.kind, 'favorite')))
      : []
    return { player, favorites: favorites.map((g) => g.id) }
  }
}
