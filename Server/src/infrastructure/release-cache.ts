import { digest } from '../modules/publishing/archive'

type Entry = { hash: string; size: number }
type Result = { source: 'hit' | 'shared' | 'read'; bytes: Promise<Uint8Array<ArrayBuffer>> }

// Only release bytes, never preview bytes or authorization decisions. The caller must
// check the current published pointer on every request, including cache hits and 304s.
export class ReleaseCache {
  private readonly pending = new Map<string, Promise<Uint8Array<ArrayBuffer>>>()
  private readonly recent = new Map<string, Uint8Array<ArrayBuffer>>()
  private reserved = 0
  private retained = 0
  constructor(
    private read: (hash: string) => Promise<Buffer>,
    private capacity = 16 * 1024 * 1024,
    private maxReading = 32 * 1024 * 1024,
    private entries = 256,
  ) {}

  get({ hash, size }: Entry): Result | undefined {
    const cached = this.recent.get(hash)
    if (cached) {
      this.recent.delete(hash)
      this.recent.set(hash, cached)
      return { source: 'hit', bytes: Promise.resolve(cached) }
    }
    const flight = this.pending.get(hash)
    if (flight) return { source: 'shared', bytes: flight }
    if (this.reserved + size > this.maxReading) return
    this.reserved += size
    const bytes = Promise.resolve()
      .then(() => this.read(hash))
      .then((data) => {
        if (data.length !== size || digest(data) !== hash) throw Error('Released file changed')
        const bytes = new Uint8Array(data)
        if (this.entries > 0 && size <= Math.min(this.capacity, 1024 * 1024)) {
          while (this.retained + size > this.capacity || this.recent.size >= this.entries) {
            const key = this.recent.keys().next().value!
            this.retained -= this.recent.get(key)!.byteLength
            this.recent.delete(key)
          }
          this.recent.set(hash, bytes)
          this.retained += size
        }
        return bytes
      })
      .finally(() => {
        this.pending.delete(hash)
        this.reserved -= size
      })
    this.pending.set(hash, bytes)
    return { source: 'read', bytes }
  }
}
