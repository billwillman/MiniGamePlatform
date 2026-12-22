import { msg } from '@mini/web-shared'
import type { Version } from '@mini/contracts'
import { GameSession, Sound, gameRoot } from '@mini/web-shared'
import { preview, unlocked } from './api'
import { body, actions, button, el, open, close, feedback } from './ui'

export async function showPreview(version: Version) {
  const { manifest, snapshot } = version
  let session: GameSession | undefined,
    ended = false
  const sync = () => session?.sync(document.hidden)
  open(msg('隔离预览 · v') + version.number, () => {
    ended = true
    session?.dispose()
    document.removeEventListener('visibilitychange', sync)
  })
  const status = el('p', 'muted', msg('正在连接游戏…'))
  const stage = el('div', 'stage')
  const touch = el('div', 'touch')
  const toggle = button(
    msg('接管游玩'),
    () => (session?.state === 'play' ? session.demo() : session?.play()),
    'primary',
  )
  toggle.disabled = true
  body.append(stage, status)
  actions.append(button(msg('退出预览'), close), toggle)
  try {
    const url = unlocked()
      ? (await preview(manifest.id, snapshot)).url
      : gameRoot(manifest.id, snapshot, 1)
    if (ended) return
    session = new GameSession(stage, { ...manifest, url }, new Sound(), {
      change(state, reason) {
        toggle.disabled = state === 'error' || state === 'loading'
        toggle.textContent = state === 'play' ? msg('返回演示') : msg('接管游玩')
        status.textContent =
          reason || (state === 'play' ? manifest.hint : msg('自动演示 · ') + manifest.title)
      },
      score() {},
    })
    stage.append(touch)
    document.addEventListener('visibilitychange', sync)
    sync()
    function point(e: PointerEvent) {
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
  } catch (e) {
    if (!ended) {
      feedback.textContent = (e as Error).message
      status.textContent = ''
      stage.remove()
    }
  }
}
