import { GameSession, Sound } from '@mini/web-shared'
import { isRealtimeRules } from '@mini/contracts'
import { connectRealtime } from './realtime'
import { api } from './player-api'
import './sandbox-room.css'

// The session has no cloud handler, save loader, run recorder or recommendation telemetry.
export async function playtest() {
  const token = new URLSearchParams(location.search).get('playtest')
  const shell = document.createElement('div'),
    stage = document.createElement('div'),
    note = document.createElement('strong')
  const launch = document.createElement('button'),
    exit = document.createElement('a'),
    invite = document.createElement('input')
  shell.className = 'test-shell'
  stage.className = 'test-frame'
  note.textContent = '正在检查联测资格…'
  launch.textContent = '进入联测'
  launch.disabled = true
  exit.textContent = '回首页'
  exit.href = '/'
  invite.readOnly = true
  invite.hidden = true
  invite.setAttribute('aria-label', '复制联测邀请')
  invite.onclick = () => invite.select()
  shell.append(note, stage, invite, launch, exit)
  document.body.replaceChildren(shell)
  let disconnect: (() => void) | undefined
  try {
    if (!token || !/^[a-f0-9-]{36}$/.test(token)) throw Error('无效的联测链接')
    const owner = await api<{ player: { id: string } | null }>('/me')
    if (!owner.player) throw Error('实时联测需要玩家账号，请先到首页登录，再打开此链接。')
    const response = await fetch('/api/v1/channels/playtest/info/' + token, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw Error('联测已结束或链接不存在')
    const { version, url } = await response.json()
    const { manifest, snapshot } = version
    if (!isRealtimeRules(manifest.multiplayer)) throw Error('此版本请从创作站单人试玩')
    let enabled = false
    const session = new GameSession(stage, { ...manifest, url }, new Sound(), {
      change(state, reason) {
        enabled = state === 'play'
        launch.disabled = state !== 'demo'
        launch.hidden = enabled
        note.textContent = reason ?? '联测 · ' + manifest.title + ' · 不计正式战绩'
      },
      score() {},
    })
    const layer = document.createElement('div')
    stage.append(layer)
    for (const [event, phase] of [
      ['pointerdown', 'down'],
      ['pointermove', 'move'],
      ['pointerup', 'up'],
      ['pointercancel', 'up'],
    ] as const) {
      layer.addEventListener(event, (e) => {
        if (!enabled) return
        if (phase === 'down') layer.setPointerCapture(e.pointerId)
        const b = layer.getBoundingClientRect()
        session.input(phase, {
          x: Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)),
          y: Math.max(0, Math.min(1, (e.clientY - b.top) / b.height)),
        })
      })
    }
    launch.onclick = () => session.play()
    let last = -Infinity
    window.addEventListener('message', (event) => {
      const frame = stage.querySelector('iframe')
      if (
        !enabled ||
        !frame ||
        frame.contentWindow !== event.source ||
        frame.src !== url ||
        event.data?.type !== 'flipplay.realtime' ||
        event.data.version !== 1 ||
        event.ports.length !== 1
      )
        return
      const port = event.ports[0]
      if (performance.now() - last < 250) {
        port.postMessage({ status: 'busy' })
        port.close()
        return
      }
      last = performance.now()
      disconnect?.()
      disconnect = connectRealtime(
        frame,
        { game: manifest.id, snapshot, channel: 'test', token },
        port,
        (_, link, signal) => {
          invite.value = link
          invite.hidden = false
          invite.select()
          signal.addEventListener(
            'abort',
            () => {
              invite.hidden = true
            },
            { once: true },
          )
        },
      )
    })
    document.addEventListener('visibilitychange', () => session.sync(document.hidden))
    window.addEventListener(
      'pagehide',
      () => {
        disconnect?.()
        session.dispose()
      },
      { once: true },
    )
  } catch (error) {
    launch.hidden = true
    note.textContent = (error as Error).message
  }
}
