import { mkdir, readFile, writeFile, unlink, link } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { digest, inspect } from '../modules/publishing/archive'
import type { FileIndex } from '../../db/schema/publishing'

export class LocalStore {
  constructor(private root: string) {}
  async setup() {
    for (const dir of ['uploads', 'drafts', 'released'])
      await mkdir(join(this.root, dir), { recursive: true })
  }
  private async put(dir: string, hash: string, data: Buffer) {
    const final = join(this.root, dir, hash),
      temp = final + '.' + randomUUID() + '.tmp'
    await writeFile(temp, data, { flag: 'wx' })
    // An atomic, create-only link makes parallel promotion of one digest idempotent.
    try {
      await link(temp, final)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || digest(await readFile(final)) !== hash)
        throw e
    } finally {
      await unlink(temp)
    }
  }
  async stage(archive: Buffer, maxBytes?: number, creator?: string) {
    const file = join(this.root, 'uploads', randomUUID() + '.zip')
    await writeFile(file, archive, { flag: 'wx' })
    try {
      const { data, ...meta } = await inspect(await readFile(file), maxBytes, creator)
      if (meta.engine) await this.put('uploads', digest(archive), archive)
      for (const [path, buffer] of data) await this.put('drafts', meta.files[path].hash, buffer)
      return meta
    } finally {
      await unlink(file)
    }
  }
  putDraft(hash: string, data: Buffer) {
    return this.put('drafts', hash, data)
  }
  async readOriginal(hash: string) {
    const bytes = await readFile(join(this.root, 'uploads', hash))
    if (digest(bytes) !== hash) throw Error('Original checksum mismatch')
    return bytes
  }
  async promote(files: FileIndex) {
    for (const { hash } of Object.values(files)) {
      const data = await this.read(hash, false)
      if (digest(data) !== hash) throw Error('Snapshot changed')
      await this.put('released', hash, data)
    }
  }
  read(hash: string, released: boolean) {
    return readFile(join(this.root, released ? 'released' : 'drafts', hash))
  }
}
