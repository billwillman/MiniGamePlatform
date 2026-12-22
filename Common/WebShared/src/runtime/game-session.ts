import { requestId as newRequestId } from './request-id'
import { locale } from '../i18n/locale'
import type {
  GameManifest,
  GameContext,
  Point,
  RunMode,
  Preference,
  Renderer,
  RenderReason,
  PlatformRequest,
  PlatformResult,
} from '@mini/contracts'
import { watchGamepad } from './gamepad'
import { connect } from '../bridge/game-channel'
import type { Sound } from '../audio/sound'
export type State = 'loading' | 'demo' | 'play' | 'error'
export type Handlers = {
  platform?: (request: PlatformRequest) => Promise<PlatformResult>
  preference?: () => Preference
  visibleBottom?: () => number | undefined
  renderer?: (active: Renderer, reason: RenderReason) => void
  change: (state: State, reason?: string) => void
  score: (n: number) => void
  frames?: (intervals: number[]) => void
  drawn?: () => void
  challenge?: (score: number, remainingMs: number) => void
  checkpoint?: (data: string, score: number, finished: boolean) => void
  restore?: () => string | undefined
  ready?: (progress: boolean) => void
}

export class GameSession {
  private channel?: ReturnType<typeof connect>
  private frame: HTMLIFrameElement
  private disposed = false
  private suspended = false
  private progress = false
  private sdk = false
  private stopPad?: () => void
  private activeRequests = 0
  private nextRequest = 0
  supportsChallenge = false
  private timed = false
  private elapsed = 0
  private watchdog: number
  private lastCheck = performance.now()
  private playRequested = false
  private attempt = ''
  state: State = 'loading'
  constructor(
    target: HTMLElement,
    private game: GameManifest & { url: string },
    private sound: Sound,
    private events: Handlers,
    private standby = false,
    private offlineDocument?: string,
  ) {
    this.suspended = standby
    const frame = (this.frame = document.createElement('iframe'))
    frame.title = game.title
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.tabIndex = -1
    frame.referrerPolicy = 'no-referrer'
    frame.onload = () => {
      if (this.disposed) return
      if (this.channel) {
        this.fail('游戏页面已重新加载')
        return
      }
      this.channel = connect(frame, (e) => {
        if (this.disposed || this.state === 'error') return
        if (e.type === 'viewport') {
          this.fitViewport(e.width, e.height)
        } else if (e.type === 'error') {
          this.fail(e.code === 'graphics' ? '图形环境暂时不可用' : '游戏运行中断')
        } else if (e.type === 'ready' && this.state === 'loading') {
          this.elapsed = 0
          this.progress = !!e.progress
          this.sdk = e.sdk === 2 && this.game.sdk?.version === 2
          this.supportsChallenge = !!e.challenge
          this.events.ready?.(this.progress)
          this.state = 'demo'
          this.run()
          this.events.change(this.state)
          if (this.playRequested) this.play()
        } else if (
          e.type === 'platform' &&
          this.canReport() &&
          this.mode() === 'play' &&
          e.attempt === this.attempt
        ) {
          void this.request(e.attempt, e.requestId, e.request)
        } else if (e.type === 'renderer' && !this.standby && this.game.renderers?.includes(e.active)) {
          this.events.renderer?.(e.active, e.reason)
        } else if (
          e.type === 'challenge' &&
          this.timed &&
          this.state === 'play' &&
          this.attempt === e.attempt
        ) {
          this.events.challenge?.(e.score, e.remainingMs)
        } else if (
          e.type === 'checkpoint' &&
          !this.timed &&
          this.mode() === 'play' &&
          this.attempt === e.attempt
        ) {
          this.events.checkpoint?.(e.data, e.score, e.finished)
        } else if (e.type === 'frames' && !this.standby && this.state === 'play') {
          this.events.frames?.(e.intervals)
        } else if (e.type === 'state' && e.mode === this.mode()) {
          if (e.mode === 'play') this.events.drawn?.()
          this.elapsed = 0
          this.events.score(e.score)
        } else if (e.type === 'tone' && this.mode() !== 'pause' && this.state !== 'loading') {
          this.sound.note(e.note)
        }
      })
    }
    this.watchdog = window.setInterval(() => {
      const now = performance.now()
      if (!this.suspended) this.elapsed += now - this.lastCheck
      this.lastCheck = now
      if (this.elapsed > (this.state === 'loading' ? 8000 : 4000)) this.fail('游戏响应超时')
    }, 500)
    if (offlineDocument) frame.srcdoc = offlineDocument
    else frame.src = game.url
    target.append(frame)
  }
  // Some isolated mobile frames report CSS dimensions divided by the device scale.
  // Only compensate a measured mismatch in BOTH axes. Never use game-supplied CSS.
  private fitViewport(width: number, height: number) {
    const dpr = window.devicePixelRatio
    const frame = this.frame
    const matches = (scale: number) =>
      Math.abs(frame.clientWidth / scale - width) <= 1 &&
      Math.abs(frame.clientHeight / scale - height) <= 1
    if (!frame.clientWidth || !frame.clientHeight) return
    if (matches(1)) {
      if (frame.style.width) frame.style.width = frame.style.height = ''
    } else if (dpr > 1 && dpr <= 4 && matches(dpr)) {
      const size = 100 * dpr + '%'
      if (frame.style.width !== size) frame.style.width = frame.style.height = size
    }
  }
  activate(events: Handlers, paused: boolean) {
    if (this.disposed || !this.standby) throw Error('Game is not on standby')
    this.events = events
    this.standby = false
    this.suspended = paused
    this.elapsed = 0
    this.lastCheck = performance.now()
    if (this.state === 'demo') {
      events.ready?.(this.progress)
      this.run()
      events.change('demo')
    }
  }
  private mode(): RunMode {
    return this.suspended || this.state === 'loading' || this.state === 'error' ? 'pause' : this.state
  }
  private canReport() {
    return this.sdk && !this.offlineDocument && !!this.events.platform && !this.timed && !this.standby
  }
  private async request(attempt: string, requestId: number, request: PlatformRequest) {
    const reply = (result: PlatformResult) => {
      if (!this.disposed && this.state === 'play' && attempt === this.attempt)
        this.channel?.send({ type: 'platform', requestId, attempt, result })
    }
    // Permit a burst of eight calls then two per second, with four in flight.
    const now = performance.now()
    if (this.activeRequests >= 4 || this.nextRequest > now + 3500) {
      reply({ kind: 'error', code: 'busy' })
      return
    }
    this.nextRequest = Math.max(now, this.nextRequest) + 500
    this.activeRequests++
    try {
      reply(await this.events.platform!(request))
    } catch {
      reply({ kind: 'error', code: 'unavailable' })
    } finally {
      this.activeRequests--
    }
  }
  private context(): GameContext {
    const { inputs, platforms, locales, orientation, sdk, multiplayer } = this.game
    const device = matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop'
    return {
      language: locale,
      text: locales?.[locale] ?? (locale === 'ja' ? locales?.en : undefined),
      orientation,
      inputs,
      supported: !platforms || platforms.includes(device),
      gamepad: !!(this.sdk && sdk?.gamepad && navigator.getGamepads),
      solo: !multiplayer,
      offline: !!this.offlineDocument,
    }
  }
  private syncGamepad() {
    if (import.meta.env.VITE_P39 === '1') {
      const actions = this.game.inputs?.filter((i) => i === 'camera' || i === 'microphone').join(' ')
      if (
        actions &&
        !this.disposed &&
        this.mode() === 'play' &&
        !this.standby &&
        !this.offlineDocument &&
        !this.timed
      )
        this.frame.dataset.actions = actions
      else delete this.frame.dataset.actions
    }
    this.frame.toggleAttribute(
      'data-multiplayer',
      !this.disposed &&
        this.mode() === 'play' &&
        !this.standby &&
        !this.offlineDocument &&
        !this.timed &&
        !!this.game.multiplayer,
    )
    if (
      !this.sdk ||
      !this.game.sdk?.gamepad ||
      this.mode() !== 'play' ||
      this.standby ||
      this.disposed
    ) {
      this.stopPad?.()
      this.stopPad = undefined
    } else {
      this.stopPad ??= watchGamepad((state) =>
        this.channel?.send({ type: 'gamepad', attempt: this.attempt, state }),
      )
    }
  }
  private run(fresh = false, tap?: Point) {
    this.channel?.send({
      type: 'run',
      context: import.meta.env.VITE_NEXT === '1' ? this.context() : undefined,
      measure: this.events.frames ? true : undefined,
      renderer: this.game.renderers ? this.events.preference?.() : undefined,
      mode: this.mode(),
      visibleBottom: this.mode() === 'demo' ? this.events.visibleBottom?.() : undefined,
      fresh,
      muted: this.standby || this.sound.muted,
      tap,
    })
    this.syncGamepad()
  }
  play(tap?: Point, challengeMs?: number) {
    if (
      challengeMs !== undefined &&
      (!this.supportsChallenge ||
        this.state !== 'demo' ||
        challengeMs !== this.game.challenge?.durationMs)
    )
      return
    if (this.state === 'loading') {
      this.playRequested = true
      return
    }
    if (this.state !== 'demo' || this.suspended) return
    this.state = 'play'
    this.timed = challengeMs !== undefined
    const fresh = this.timed || this.game.takeover === 'fresh'
    this.attempt = newRequestId()
    this.channel?.send({
      type: 'run',
      context: import.meta.env.VITE_NEXT === '1' ? this.context() : undefined,
      measure: this.events.frames ? true : undefined,
      renderer: this.game.renderers ? this.events.preference?.() : undefined,
      mode: 'play',
      muted: this.sound.muted,
      fresh,
      tap: fresh ? undefined : tap,
      attempt: this.attempt,
      sdk: this.canReport() ? 2 : undefined,
      challengeMs,
      restore: this.timed ? undefined : this.events.restore?.(),
    })
    this.events.change('play')
    this.syncGamepad()
  }
  demo() {
    if (this.state !== 'play') return
    this.state = 'demo'
    this.timed = false
    this.sound.silence()
    this.run(true)
    this.events.change('demo')
  }
  sync(suspended: boolean) {
    if (this.suspended !== suspended) {
      this.lastCheck = performance.now()
      this.suspended = suspended
      if (suspended) this.sound.silence()
    }
    if (this.state === 'play' || this.state === 'demo') this.run()
  }
  input(phase: 'down' | 'move' | 'up', point: Point) {
    if (this.mode() === 'play') this.channel?.send({ type: 'input', phase, point })
  }
  private fail(reason: string) {
    if (this.disposed) return
    this.state = 'error'
    this.dispose()
    this.events.change('error', reason)
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.syncGamepad()
    clearInterval(this.watchdog)
    if (!this.standby) this.sound.silence()
    this.channel?.close()
    this.frame.onload = null
    this.frame.remove()
  }
}
