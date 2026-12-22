import { requestId as newRequestId } from '@mini/web-shared'
import { msg } from '@mini/web-shared'
import type { Save, Activity } from '@mini/contracts'
import type { Game } from '../feed/catalog'
import type { State } from '@mini/web-shared'
import { api, ApiError, gamePath } from '../features/player-api'
import { postpone, flushDelayed, saveReceipts, pending } from './deferred'

type Checkpoint = { data: string | null; score: number }
type Play = {
  id: Promise<string>
  elapsed: number
  latest?: Checkpoint
  sent?: Checkpoint
  lastWrite: number
  finished: boolean
}
const queue = new Map<string, Promise<void>>()

// A card owns the server-side game ID and account. The iframe receives only its own game state.
export class LiveCard {
  private lastHeartbeat = 0
  private sharingDisabled = false
  private waiting?: string
  private presence(active: boolean) {
    if (import.meta.env.VITE_P50 !== '1' || !this.play || !this.actor || this.sharingDisabled) return
    this.lastHeartbeat = performance.now()
    const current = this.play
    void current.id.then((run) => {
      if (!run || (active && (this.paused || this.closed || this.play !== current || current.finished)))
        return
      void api<{ enabled?: boolean }>('/identity/presence', { run, active }, this.actor, true)
        .then((result) => {
          if (active && this.play === current && result.enabled === false) this.sharingDisabled = true
        })
        .catch(() => {})
    })
  }
  private card = newRequestId()
  private path: string
  private key: string
  private state: State = 'loading'
  private paused = false
  private visibleMs = 0
  private exposed = false
  private last = performance.now()
  private play?: Play
  private timer = 0
  private closed = false
  private save?: Save
  private supported = false
  private stopped = false
  private problem = ''
  private sentError = false
  constructor(
    private game: Game,
    private actor: string,
    private status: (s: string, continueGame: boolean) => void,
    private notify: (s: string) => void,
  ) {
    this.path = gamePath(game.id)
    this.key = actor + ':' + game.id
  }
  async prepare() {
    if (!this.actor) return
    try {
      await queue.get(this.key)
      if (
        import.meta.env.VITE_P50 === '1' &&
        pending(this.actor).some((v) => v.item.save && v.item.game === this.game.id && !v.item.conflict)
      ) {
        await Promise.race([
          flushDelayed(this.actor),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ])
      }
      this.save = await api<Save>(this.path + '/saves/auto', undefined, this.actor, false, 3000)
    } catch {
      this.problem = msg('读档失败，本局不同步')
    }
  }
  ready(supported: boolean) {
    this.supported = supported
    this.last = performance.now()
    this.timer = window.setInterval(() => this.tick(), 500)
    this.display()
  }
  get runId() {
    return this.play?.id
  }
  get canResume() {
    return !this.problem && !!this.save?.data
  }
  get unavailable() {
    return !!this.problem
  }
  private display() {
    if (this.closed) return
    const message =
      this.problem ||
      (!this.actor
        ? ''
        : !this.supported
          ? msg('当前版本不支持存档')
          : this.save?.data
            ? msg('云存档 · ') + this.save.score + msg(' 分')
            : msg('已登录'))
    this.status(message, !!this.save?.data && this.supported && !this.problem)
  }
  restore() {
    if (this.play || this.stopped || !this.supported || this.problem) return
    return this.save?.data ?? undefined
  }
  private mark(kind: Activity) {
    void api(this.path + '/events', { card: this.card, kind }, undefined, true).catch(() => {})
  }
  private tick() {
    const now = performance.now()
    if (!this.paused && (this.state === 'play' || this.state === 'demo')) {
      this.visibleMs += now - this.last
      if (!this.exposed && this.visibleMs >= 1000) {
        this.exposed = true
        this.mark('exposure')
      }
      if (this.play) {
        if (now - this.lastHeartbeat > 20000 && !this.play.finished) this.presence(true)
        this.play.elapsed += now - this.last
        if (now - this.play.lastWrite >= 5000) this.flush(this.play)
      }
    }
    this.last = now
  }
  pause(paused: boolean) {
    this.tick()
    if (this.paused === paused) return
    this.paused = paused
    if (!paused) this.sharingDisabled = false
    if (this.play && !this.play.finished) this.presence(!paused)
    if (paused && this.play) this.flush(this.play)
  }
  change(state: State) {
    if (this.closed) return
    this.tick()
    if (state === 'error' && !this.sentError) {
      this.sentError = true
      this.mark('error')
    }
    if (state === 'play' && !this.play) {
      const id = api<{ id: string }>(this.path + '/runs', { snapshot: this.game.snapshot }, this.actor)
        .then((r) => r.id)
        .catch(() => {
          this.problem = msg('游玩记录未同步')
          this.display()
          return ''
        })
      this.play = { id, elapsed: 0, lastWrite: performance.now(), finished: false }
      this.sharingDisabled = false
      if (!this.paused) this.presence(true)
    } else if (state !== 'play' && this.play) {
      this.presence(false)
      this.flush(this.play)
      this.play = undefined
      this.display()
    }
    this.state = state
  }
  checkpoint(data: string, score: number, finished: boolean) {
    if (this.state !== 'play' || this.paused || !this.play || this.play.finished) return
    this.play.latest = { data: finished ? null : data, score }
    this.play.finished = finished
    if (finished) this.presence(false)
  }
  private flush(play: Play) {
    const latest = play.latest,
      finished = play.finished,
      millis = Math.round(play.elapsed)
    play.lastWrite = performance.now()
    const dirty = !!latest && latest !== play.sent
    play.sent = latest
    const key = this.key
    const task = (queue.get(key) ?? Promise.resolve()).then(async () => {
      const run = await play.id
      if (!run) return
      if (dirty && this.actor && this.supported && this.save && !this.stopped) {
        try {
          const saved = await api<Save>(
            this.path + '/saves/auto',
            { ...latest, revision: this.save.revision, run },
            this.actor,
            true,
          )
          this.save = saved
          this.problem = ''
          this.display()
        } catch (e) {
          const conflict = e instanceof ApiError && e.status === 409
          const held =
            import.meta.env.VITE_P50 === '1' &&
            this.game.snapshot &&
            e instanceof ApiError &&
            [0, 503, 504].includes(e.status) &&
            postpone({
              actor: this.actor,
              game: this.game.id,
              snapshot: this.game.snapshot,
              ruleVersion: this.game.sdk?.ruleVersion ?? 1,
              run,
              save: { ...latest, revision: this.save.revision },
            })
          if (held && !this.closed) {
            if (this.waiting) saveReceipts.delete(this.waiting)
            this.waiting = run
            const failedRevision = this.save.revision
            saveReceipts.set(run, (saved) => {
              saveReceipts.delete(run)
              if (!this.closed && this.save?.revision === failedRevision) {
                this.save = saved
                this.problem = ''
                this.display()
              }
            })
          }
          this.problem = held
            ? msg('进度已保存在本机，联网后重试')
            : conflict
              ? msg('存档冲突 · 请重新进入')
              : msg('同步中断 · 请重新进入')
          this.stopped = !held
          this.display()
          if (!this.closed) this.notify((e as Error).message)
        }
      }
      await api('/runs/' + run, { millis, finished }, this.actor, true).catch(() => {})
    })
    queue.set(key, task)
    void task.finally(() => {
      if (queue.get(key) === task) queue.delete(key)
    })
  }
  async settled() {
    await queue.get(this.key)
  }
  close(switched: boolean) {
    if (this.closed) return
    clearInterval(this.timer)
    if (this.waiting) saveReceipts.delete(this.waiting)
    this.tick()
    if (this.play) this.flush(this.play)
    this.presence(false)
    if (switched && (this.state === 'demo' || this.state === 'play')) this.mark('swipe')
    this.closed = true
  }
}
