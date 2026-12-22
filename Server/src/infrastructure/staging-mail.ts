import type { Pool } from 'pg'
import { LocalMail, type MailDelivery } from './local-mail'
import { Problem } from '../modules/publishing/problem'

export class StagingMail implements MailDelivery {
  readonly delivery: 'p9-local' | 'email'
  constructor(
    private pool: Pool,
    private target: LocalMail | { key: string; from: string },
    private limit: number,
  ) {
    this.delivery = target instanceof LocalMail ? 'p9-local' : 'email'
  }
  async deliver(id: string, code: string, email: string) {
    const budget = await this.pool.query(
      `INSERT INTO mail_budget(minute,issued)
     VALUES(date_trunc('minute',now()),1)
     ON CONFLICT(minute) DO UPDATE SET issued=mail_budget.issued+1
     WHERE mail_budget.issued<$1 RETURNING issued`,
      [this.limit],
    )
    if (!budget.rowCount) throw new Problem('请求过于频繁，请稍后再试', 429)
    if (this.target instanceof LocalMail) return this.target.deliver(id, code)
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: {
        Authorization: 'Bearer ' + this.target.key,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'login/' + id,
      },
      body: JSON.stringify({
        from: this.target.from,
        to: [email],
        subject: 'FlipPlay 登录验证码',
        text: '本次验证码为 ' + code + '，5 分钟内有效。请勿转发。',
      }),
    }).catch(() => null)
    await response?.body?.cancel()
    if (!response?.ok) throw new Problem('邮件服务暂时不可用，请稍后重试', 503)
  }
  async remove(id: string) {
    if (this.target instanceof LocalMail) await this.target.remove(id)
  }
}
