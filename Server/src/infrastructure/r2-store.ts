import { AwsClient } from 'aws4fetch'
import { digest, inspect } from '../modules/publishing/archive'
import type { FileIndex } from '../../db/schema/publishing'

// Private bucket only. The public games host still resolves every request against the live pointer.
export class R2Store {
  private signer: AwsClient
  private base: string
  constructor(account: string, bucket: string, accessKeyId: string, secretAccessKey: string) {
    if (!/^[0-9a-f]{32}$/.test(account) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))
      throw Error('Invalid R2 binding')
    this.base = 'https://' + account + '.r2.cloudflarestorage.com/' + bucket + '/'
    this.signer = new AwsClient({
      accessKeyId,
      secretAccessKey,
      service: 's3',
      region: 'auto',
      retries: 0,
    })
  }
  private async object(hash: string, released: boolean, data?: Buffer, archive = false) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('Invalid object digest')
    const url =
      this.base + (archive ? 'uploads/' + hash + '.zip' : (released ? 'released/' : 'drafts/') + hash)
    const request = await this.signer.sign(url, {
      method: data ? 'PUT' : 'GET',
      body: data ? new Uint8Array(data) : undefined,
    })
    const res = await fetch(request, { redirect: 'error', signal: AbortSignal.timeout(10000) })
    if (!res.ok) {
      await res.body?.cancel()
      throw Error('Private store unavailable')
    }
    return res
  }
  private async put(hash: string, released: boolean, data: Buffer) {
    const res = await this.object(hash, released, data)
    await res.body?.cancel()
  }
  async stage(archive: Buffer, maxBytes?: number, creator?: string) {
    const { data, ...meta } = await inspect(archive, maxBytes, creator)
    const upload = await this.object(meta.engine ? digest(archive) : meta.snapshot, false, archive, true)
    await upload.body?.cancel()
    await this.batch([...data], ([path, buffer]) => this.put(meta.files[path].hash, false, buffer))
    return meta
  }
  async promote(files: FileIndex) {
    await this.batch(Object.values(files), async ({ hash }) =>
      this.put(hash, true, await this.read(hash, false)),
    )
  }
  private async batch<T>(items: T[], send: (item: T) => Promise<void>) {
    for (let i = 0; i < items.length; i += 4) {
      const results = await Promise.allSettled(items.slice(i, i + 4).map(send))
      if (results.some((r) => r.status === 'rejected')) throw Error('Private object batch failed')
    }
  }
  putDraft(hash: string, data: Buffer) {
    return this.put(hash, false, data)
  }
  readOriginal(hash: string) {
    return this.read(hash, false, true)
  }
  async read(hash: string, released: boolean, original = false) {
    const res = await this.object(hash, released, undefined, original)
    const size = Number(res.headers.get('content-length'))
    if (
      !res.headers.has('content-length') ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > (original ? 64 : 32) * 1024 * 1024
    ) {
      await res.body?.cancel()
      throw Error('Unexpected object size')
    }
    const data = Buffer.from(await res.arrayBuffer())
    if (data.length !== size || digest(data) !== hash) throw Error('Object digest mismatch')
    return data
  }
}
