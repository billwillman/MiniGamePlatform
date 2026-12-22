import { mkdir, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
export interface MailDelivery {
  delivery?: 'email' | 'p9-local'
  deliver(id: string, code: string, email: string): Promise<void>
  remove(id: string): Promise<void>
}
// Only the local server writes these development messages. Never expose this folder via HTTP.
export class LocalMail {
  constructor(private dir: string) {}
  async deliver(id: string, code: string) {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const file = join(this.dir, id + '.txt')
    await writeFile(file, code, { flag: 'wx', mode: 0o600 })
  }
  async remove(id: string) {
    await unlink(join(this.dir, id + '.txt')).catch(() => {})
  }
}
