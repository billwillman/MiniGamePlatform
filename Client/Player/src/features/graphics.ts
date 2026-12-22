import { msg } from '@mini/web-shared'
import {
  isPreference,
  renderers,
  type GameManifest,
  type Preference,
  type Renderer,
  type RenderReason,
} from '@mini/contracts'
import './graphics.css'

const labels: Record<Preference, string> = {
  auto: msg('自动选择'),
  webgpu: 'WebGPU',
  webgl2: 'WebGL 2.0',
  webgl: 'WebGL 1.0',
  canvas2d: 'Canvas 2D',
}
const details: Record<RenderReason, string> = {
  initial: msg('当前使用'),
  fallback: msg('首选方式不可用，已切换至'),
  lost: msg('图形设备连接中断，已切换至'),
  timeout: msg('图形初始化超时，已切换至'),
}

export class GraphicsPanel {
  private trigger = document.querySelector<HTMLButtonElement>('#graphics')!
  private sheet = document.querySelector<HTMLDialogElement>('#graphics-sheet')!
  private status = document.querySelector<HTMLElement>('#graphics-status')!
  private list = document.querySelector<HTMLElement>('#graphics-list')!
  private memory = new Map<string, Preference>()
  preference: Preference = 'auto'
  get open() {
    return this.sheet.open
  }
  private overlays = [
    document.querySelector<HTMLElement>('.description')!,
    document.querySelector<HTMLElement>('.actions')!,
  ]
  visibleBottom() {
    if (this.trigger.hidden) return
    const box = this.stage.getBoundingClientRect()
    let edge = box.bottom
    for (const layer of this.overlays) {
      const rect = layer.getBoundingClientRect()
      if (rect.height > 0 && rect.top > box.top) edge = Math.min(edge, rect.top)
    }
    return box.height ? Math.min(1, (edge - box.top) / box.height) : 1
  }
  constructor(
    private stage: HTMLElement,
    sync: () => void,
  ) {
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => {
        if (!this.trigger.hidden && stage.dataset.state === 'demo') sync()
      })
      for (const node of [stage, ...this.overlays]) observer.observe(node)
    }
    this.trigger.onclick = () => {
      this.sheet.showModal()
      this.list.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
      sync()
    }
    document.querySelector<HTMLButtonElement>('#graphics-close')!.onclick = () => this.sheet.close()
    this.sheet.onclose = sync
  }
  attach(game: GameManifest) {
    delete this.stage.dataset.renderer
    delete this.stage.dataset.renderReason
    this.preference = 'auto'
    this.list.replaceChildren()
    this.trigger.hidden = !game.renderers?.length
    // An engine can list compatible APIs without offering host-controlled selection.
    // Keep the viewport contract intact while waiting for an actual renderer report.
    if (import.meta.env.VITE_P50 === '1') this.trigger.style.visibility = 'hidden'
    if (this.trigger.hidden) return
    const key = 'flipplay.renderer.v1.' + game.id
    const options: Preference[] = ['auto', ...renderers.filter((k) => game.renderers?.includes(k))]
    let saved: unknown = this.memory.get(key)
    try {
      saved ??= localStorage.getItem(key)
    } catch {
      /* Restricted storage. */
    }
    if (isPreference(saved) && options.includes(saved)) this.preference = saved
    this.waiting()
    for (const id of options) {
      const button = document.createElement('button')
      button.dataset.preference = id
      button.setAttribute('aria-pressed', String(id === this.preference))
      button.textContent = labels[id]
      button.onclick = () => {
        if (this.preference !== id) {
          this.preference = id
          this.memory.set(key, id)
          try {
            localStorage.setItem(key, id)
          } catch {
            /* Keep the in-memory choice. */
          }
          for (const b of this.list.children) b.setAttribute('aria-pressed', String(b === button))
          this.waiting()
        }
        this.sheet.close()
      }
      this.list.append(button)
    }
  }
  private waiting() {
    this.trigger.querySelector('span')!.textContent = msg('选择中…')
    this.status.textContent = msg('正在选择渲染方式…')
  }
  show(active: Renderer, reason: RenderReason) {
    this.trigger.style.removeProperty('visibility')
    this.stage.dataset.renderer = active
    this.stage.dataset.renderReason = reason
    this.trigger.querySelector('span')!.textContent = labels[active]
    this.status.textContent = details[reason] + ' ' + labels[active]
    this.trigger.title = this.status.textContent
  }
}
