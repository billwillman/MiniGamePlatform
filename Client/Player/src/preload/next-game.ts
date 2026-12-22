import { msg } from '@mini/web-shared'
import { GameSession, type Sound } from '@mini/web-shared'
import type { Game } from '../feed/catalog'
import './next-game.css'

type Device = Navigator & {
  connection?: EventTarget & { saveData?: boolean; effectiveType?: string; type?: string }
  deviceMemory?: number
}
type Standby = { game: Game; pane: HTMLElement; session: GameSession }
const preference = 'flipplay.preload.v1'
const device = navigator as Device

export function policy(compact: boolean) {
  const net = device.connection
  if (
    !device.onLine ||
    net?.saveData ||
    net?.type === 'cellular' ||
    ['slow-2g', '2g', '3g'].includes(net?.effectiveType ?? '')
  )
    return msg('当前网络下暂停预载')
  if (device.deviceMemory && device.deviceMemory <= 2) return msg('设备内存有限，按需加载')
  return compact ? 512 * 1024 : 2 * 1024 * 1024
}

export class NextGame {
  private cover?: HTMLImageElement
  private coverTimer = 0
  private clearCover() {
    clearTimeout(this.coverTimer)
    this.cover?.removeAttribute('src')
    this.cover = undefined
  }
  private timer = 0
  private expiry = 0
  private slot?: Standby
  private scheduled?: Game
  private enabled = true
  private cooling = 0
  private button = document.querySelector<HTMLButtonElement>('#preload')!
  private status = this.button.querySelector('small')!
  constructor(
    private frames: HTMLElement,
    private sound: Sound,
    private refresh: () => void,
  ) {
    try {
      this.enabled = localStorage.getItem(preference) !== 'off'
    } catch {
      /* Private browsing */
    }
    this.button.hidden = false
    this.button.setAttribute('aria-checked', String(this.enabled))
    this.button.onclick = () => {
      this.enabled = !this.enabled
      try {
        localStorage.setItem(preference, this.enabled ? 'auto' : 'off')
      } catch {
        /* Tab only */
      }
      this.button.setAttribute('aria-checked', String(this.enabled))
      this.refresh()
    }
    addEventListener('online', this.refresh)
    addEventListener('offline', this.refresh)
    device.connection?.addEventListener?.('change', this.refresh)
    addEventListener('storage', (event) => {
      if (event.key !== preference) return
      this.enabled = event.newValue !== 'off'
      this.button.setAttribute('aria-checked', String(this.enabled))
      this.refresh()
    })
  }
  private cancelTimer() {
    clearTimeout(this.timer)
    this.scheduled = undefined
  }
  drop() {
    this.clearCover()
    this.cancelTimer()
    clearTimeout(this.expiry)
    this.slot?.session.dispose()
    this.slot?.pane.remove()
    this.slot = undefined
  }
  private idle(reason: string) {
    this.drop()
    this.status.textContent = reason
  }
  // Retain the same DOM node through catalog revalidation. Moving an iframe
  // between parents would reload the game and invalidate its MessagePort.
  selecting(id: string | null) {
    this.cancelTimer()
    if (this.slot?.game.id !== id) this.drop()
  }
  take(game: Game) {
    const slot = this.slot
    if (slot && slot.game.url === game.url && !document.hidden) {
      this.slot = undefined
      this.drop()
      slot.pane.inert = false
      slot.pane.removeAttribute('aria-hidden')
      slot.pane.classList.remove('standby')
      return slot
    }
    this.drop()
  }
  plan(game: Game | undefined, compact: boolean, waiting: boolean, playing: boolean, later?: Game) {
    this.planNext(game, compact, waiting, playing)
    if (import.meta.env.VITE_PHASE !== 'p20' && import.meta.env.VITE_PHASE !== 'p18') return
    this.clearCover()
    const budget = policy(compact)
    if (
      !this.enabled ||
      waiting ||
      playing ||
      document.hidden ||
      typeof budget !== 'number' ||
      !later?.snapshot ||
      !later.bytes ||
      later.id === game?.id ||
      later.bytes > budget / 2
    )
      return
    const reserved = this.slot?.game.bytes ?? this.scheduled?.bytes ?? 0
    if (later.bytes + reserved > budget) return
    this.coverTimer = window.setTimeout(
      () => {
        if (document.hidden || !this.enabled || typeof policy(compact) !== 'number') return
        const image = (this.cover = new Image())
        image.fetchPriority = 'low'
        image.decoding = 'async'
        image.src = later.cover
      },
      compact ? 2000 : 1450,
    )
  }
  private planNext(game: Game | undefined, compact: boolean, waiting: boolean, playing: boolean) {
    if (!this.enabled) return this.idle(msg('已关闭 · 切换时再加载'))
    if (document.hidden) return this.idle(msg('后台暂停'))
    if (playing) return this.idle(msg('游玩中 · 优先当前游戏'))
    const budget = policy(compact)
    if (typeof budget === 'string') return this.idle(budget)
    if (waiting) {
      if (this.slot && (this.slot.game.bytes ?? Infinity) > budget)
        return this.idle(msg('下一款按需加载'))
      if (!this.slot) this.status.textContent = msg('空闲时自动准备')
      this.cancelTimer()
      return
    }
    if (!game) return this.idle(msg('没有下一款游戏'))
    const bytes = game.bytes ?? 0
    if (game.preload !== 'paused' || !game.snapshot || bytes <= 0 || bytes > budget)
      return this.idle(msg('下一款按需加载'))
    if (this.slot?.game.url === game.url) return
    if (this.scheduled?.url === game.url) return
    if (performance.now() < this.cooling) return this.idle(msg('稍后再试 · 可正常切换'))
    this.drop()
    this.status.textContent = msg('即将准备 · ') + game.title
    this.scheduled = game
    this.timer = window.setTimeout(
      () => {
        this.scheduled = undefined
        if (document.hidden || !this.enabled || typeof policy(compact) === 'string') return
        this.status.textContent = msg('正在准备 · ') + game.title
        const pane = document.createElement('div')
        pane.className = 'pane standby'
        pane.inert = true
        pane.setAttribute('aria-hidden', 'true')
        this.frames.append(pane)
        const fail = () => {
          if (this.slot?.pane !== pane) return
          this.cooling = performance.now() + 15000
          this.idle(msg('稍后再试 · 可正常切换'))
        }
        const session = new GameSession(
          pane,
          game,
          this.sound,
          {
            change: (state) => {
              if (state === 'error') return fail()
              if (state === 'demo') {
                clearTimeout(this.expiry)
                pane.dataset.ready = 'true'
                this.status.textContent = msg('已就绪 · ') + game.title
              }
            },
            score: () => {},
          },
          true,
        )
        this.slot = { game, pane, session }
        this.expiry = window.setTimeout(fail, 6000)
      },
      compact ? 1200 : 850,
    )
  }
}
