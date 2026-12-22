import pg from 'pg'
import { Problem } from '../modules/publishing/problem'
type Subscriber = { send: (version?: string) => void; close: () => void }

// One LISTEN connection per process. Notifications are hints and carry no player data.
export class RoomEvents {
  private rooms = new Map<string, Set<Subscriber>>()
  private count = 0
  private listener?: pg.Client
  private reconnect?: NodeJS.Timeout
  private stopped = false
  private timer = setInterval(() => {
    for (const subscribers of this.rooms.values()) for (const sub of subscribers) sub.send()
  }, 15000)
  constructor(
    private config: pg.ClientConfig,
    private alert: () => void,
  ) {
    void this.connect()
  }
  private async connect() {
    if (this.stopped) return
    const client = (this.listener = new pg.Client(this.config))
    const reset = () => {
      if (this.listener !== client || this.stopped) return
      this.listener = undefined
      this.alert()
      void client.end().catch(() => {})
      this.reconnect = setTimeout(() => void this.connect(), 2000 + Math.random() * 2000)
    }
    client.on('error', reset)
    client.on('end', reset)
    client.on('notification', (event) => {
      const [room, rev] = (event.payload ?? '').split(':')
      if (!/^\d+$/.test(rev)) return
      for (const sub of this.rooms.get(room) ?? []) sub.send(rev)
    })
    try {
      await client.connect()
      await client.query('LISTEN flip_room')
      for (const subscribers of this.rooms.values()) for (const sub of subscribers) sub.send('0')
    } catch {
      reset()
    }
  }
  subscribe(code: string, signal: AbortSignal) {
    const group = this.rooms.get(code) ?? new Set<Subscriber>()
    if (this.stopped || this.count >= 2048 || group.size >= 256)
      throw new Problem('观战人数已满，请稍后重试', 503)
    const encode = new TextEncoder()
    let close: () => void
    const stream = new ReadableStream<Uint8Array>(
      {
        start: (ctrl) => {
          let closed = false
          const sub: Subscriber = {
            send: (version) => {
              if (closed) return
              if ((ctrl.desiredSize ?? 0) <= 0) return close()
              ctrl.enqueue(encode.encode(version ? 'data: ' + version + '\n\n' : ': ping\n\n'))
            },
            close: () => close(),
          }
          const ttl = setTimeout(() => close(), 240000 + Math.random() * 30000)
          close = () => {
            if (closed) return
            closed = true
            clearTimeout(ttl)
            signal.removeEventListener('abort', close)
            if (group.delete(sub)) this.count--
            if (!group.size) this.rooms.delete(code)
            try {
              ctrl.close()
            } catch {
              /* reader already cancelled */
            }
          }
          this.rooms.set(code, group)
          group.add(sub)
          this.count++
          signal.addEventListener('abort', close, { once: true })
          if (signal.aborted) close()
          else sub.send('0')
        },
        cancel: () => close(),
      },
      { highWaterMark: 8 },
    )
    return stream
  }
  async stop() {
    this.stopped = true
    clearTimeout(this.reconnect)
    clearInterval(this.timer)
    for (const subscriptions of this.rooms.values()) for (const sub of subscriptions) sub.close()
    await this.listener?.end().catch(() => {})
  }
}
