import { requestId as newRequestId } from './request-id'
/** Host-only contract. Transport and consent belong to the host, never to game iframes. */
export type Transport = 'ble' | 'lan'
export type Topic = 'release' | 'friend' | 'match'
export type DeviceState = 'idle' | 'blocked' | 'waiting' | 'confirm' | 'connected' | 'expired'
export interface DeviceBridge {
  readonly state: DeviceState
  readonly topics: ReadonlySet<Topic>
  authorize(allow: boolean): void
  pair(kind: Transport, code: string): void
  confirm(): void
  move(move: 'left' | 'right'): boolean
  disconnect(): void
  subscribe(topic: Topic, enable: boolean): boolean
  receive(topic: Topic, eventId: string): boolean
  reset(): void
}
type Packet = {
  type: 'hello' | 'ack' | 'accept' | 'move' | 'leave'
  peer: string
  to?: string
  seq: number
  move?: 'left' | 'right'
}
const validTopic = (s: string) => ['release', 'friend', 'match'].includes(s)

/** Local harness only. No system permissions, credentials, networking or push tokens. */
export class LocalDevice implements DeviceBridge {
  private consent = false
  private channel?: BroadcastChannel
  private me = ''
  private peer = ''
  private local = false
  private remote = false
  private next = 0
  private last = 0
  private deadline?: number
  private events = new Set<string>()
  private subscriptions = new Set<Topic>()
  private tokens = 0
  private start = 0
  state: DeviceState = 'idle'
  get topics(): ReadonlySet<Topic> {
    return this.subscriptions
  }
  constructor(
    private scope: string,
    private changed: (move?: 'left' | 'right') => void,
  ) {}
  authorize(allow: boolean) {
    if (!allow) this.reset()
    this.consent = allow
    if (!allow || this.state === 'blocked') this.state = allow ? 'idle' : 'blocked'
    this.changed()
  }
  pair(kind: Transport, code: string) {
    this.disconnect()
    if (
      !this.consent ||
      !/^\d{6}$/.test(code) ||
      !['ble', 'lan'].includes(kind) ||
      document.hidden ||
      typeof BroadcastChannel === 'undefined'
    ) {
      this.state = 'blocked'
      this.changed()
      return
    }
    try {
      this.me = newRequestId()
      const channel = (this.channel = new BroadcastChannel(
        ['flipplay.sim.v1', this.scope, kind, code].join('/'),
      ))
      channel.onmessage = (e) => {
        if (this.channel !== channel || typeof e.data !== 'string' || e.data.length > 1024) return
        try {
          this.handle(JSON.parse(e.data))
        } catch {
          return
        }
      }
      this.state = 'waiting'
      this.arm(60000)
      this.post('hello')
      this.changed()
    } catch {
      this.disconnect()
      this.state = 'blocked'
      this.changed()
    }
  }
  private arm(ms: number) {
    clearTimeout(this.deadline)
    this.deadline = window.setTimeout(() => {
      this.disconnect()
      this.state = 'expired'
      this.changed()
    }, ms)
  }
  private post(type: Packet['type'], move?: Packet['move']) {
    this.channel?.postMessage(
      JSON.stringify({ type, move, peer: this.me, to: this.peer || undefined, seq: ++this.next }),
    )
  }
  private handle(packet: Packet) {
    if (
      !packet ||
      typeof packet.peer !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(packet.peer) ||
      packet.peer === this.me ||
      (packet.type !== 'hello' && packet.to !== this.me) ||
      (this.peer && packet.peer !== this.peer) ||
      !Number.isSafeInteger(packet.seq) ||
      packet.seq <= this.last
    )
      return
    if (!this.peer) {
      if (packet.type !== 'hello' && packet.type !== 'ack') return
      this.peer = packet.peer
      this.state = 'confirm'
      if (packet.type === 'hello') this.post('ack')
    }
    this.last = packet.seq
    if (packet.type === 'leave') {
      this.disconnect()
      return
    }
    if (packet.type === 'accept') this.remote = true
    if (
      packet.type === 'move' &&
      this.state === 'connected' &&
      (packet.move === 'left' || packet.move === 'right')
    ) {
      this.changed(packet.move)
      return
    }
    this.sync()
  }
  private sync() {
    if (this.remote && this.local && this.state === 'confirm') {
      this.state = 'connected'
      this.arm(300000)
    }
    this.changed()
  }
  confirm() {
    if (this.state !== 'confirm' || this.local) return
    this.local = true
    this.post('accept')
    this.sync()
  }
  move(move: 'left' | 'right') {
    if (this.state !== 'connected' || !['left', 'right'].includes(move) || document.hidden) return false
    const now = performance.now()
    if (now - this.start >= 1000) {
      this.start = now
      this.tokens = 0
    }
    if (this.tokens >= 24) return false
    this.tokens++
    this.post('move', move)
    return true
  }
  disconnect() {
    clearTimeout(this.deadline)
    if (this.peer) this.post('leave')
    this.channel?.close()
    this.channel = undefined
    this.me = this.peer = ''
    this.next = this.last = this.tokens = 0
    this.local = this.remote = false
    this.state = 'idle'
    this.changed()
  }
  subscribe(topic: Topic, enable: boolean) {
    if (!validTopic(topic) || !this.consent) return false
    if (enable) this.subscriptions.add(topic)
    else this.subscriptions.delete(topic)
    this.changed()
    return true
  }
  receive(topic: Topic, eventId: string) {
    if (!this.consent || !this.subscriptions.has(topic) || !/^[a-z0-9_-]{1,64}$/.test(eventId))
      return false
    const key = topic + '/' + eventId
    if (this.events.has(key)) return false
    if (this.events.size >= 128) this.events.delete(this.events.values().next().value!)
    this.events.add(key)
    return true
  }
  reset() {
    this.consent = false
    this.events.clear()
    this.subscriptions.clear()
    this.disconnect()
  }
}
