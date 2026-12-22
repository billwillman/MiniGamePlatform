import { msg } from '@mini/web-shared'
import type { CreatorVersion } from '@mini/contracts'
import { GameSession, Sound } from '@mini/web-shared'
import { open, panel, actions, node, button } from './ui'

export function preview(version: CreatorVersion, url: string, key?: string) {
  const stage = node('div', '', 'stage'),
    status = node('p', msg('正在加载隔离预览…'))
  let session: GameSession | undefined
  const sync = () => session?.sync(document.hidden)
  open(msg('隔离预览 · v') + version.number, () => {
    session?.dispose()
    document.removeEventListener('visibilitychange', sync)
  })
  const toggle = button(
    msg('接管游玩'),
    () => (session?.state === 'play' ? session.demo() : session?.play()),
    'primary',
  )
  toggle.disabled = true
  panel.append(stage, status)
  actions.append(toggle)
  session = new GameSession(stage, { ...version.manifest, url }, new Sound(), {
    change(state, reason) {
      toggle.disabled = state === 'error' || state === 'loading'
      toggle.textContent = state === 'play' ? msg('返回演示') : msg('接管游玩')
      status.textContent =
        reason ||
        (state === 'play' ? version.manifest.hint : msg('自动演示 · ') + version.manifest.title)
    },
    score() {},
    restore() {
      if (key)
        try {
          return sessionStorage.getItem(key) ?? undefined
        } catch {}
    },
    checkpoint(data) {
      if (key)
        try {
          sessionStorage.setItem(key, data)
        } catch {}
    },
  })
  const touch = node('div', '', 'touch')
  stage.append(touch)
  document.addEventListener('visibilitychange', sync)
  sync()
  const point = (e: PointerEvent) => {
    const r = stage.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    }
  }
  touch.onpointerdown = (e) => {
    touch.setPointerCapture(e.pointerId)
    if (session?.state === 'demo') session.play(point(e))
    else session?.input('down', point(e))
  }
  touch.onpointermove = (e) => {
    if (touch.hasPointerCapture(e.pointerId)) session?.input('move', point(e))
  }
  touch.onpointerup = touch.onpointercancel = (e) => session?.input('up', point(e))
}
