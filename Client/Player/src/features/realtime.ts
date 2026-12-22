import {
  validLane,
  validRealtimeCode,
  type Identity,
  type RallyScope,
  type RealtimeFrame,
  type RealtimeOpen,
  type RealtimeStatus,
} from '@mini/contracts'
import { api, ApiError } from './player-api'

export function connectRealtime(
  frame: HTMLIFrameElement,
  scope: RallyScope | { game: string; snapshot: string; channel: 'test'; token: string },
  port: MessagePort,
  invite: (watch: boolean, url: string, signal: AbortSignal) => void,
) {
  const ctl = new AbortController(),
    { channel, game, snapshot } = scope
  const path = '/rooms/realtime'
  const source = frame.src
  const live = () =>
    !ctl.signal.aborted &&
    !document.hidden &&
    frame.isConnected &&
    frame.src === source &&
    frame.hasAttribute('data-multiplayer') &&
    !frame.hasAttribute('srcdoc')
  const observer = new MutationObserver(() => {
    if (!live()) stop()
  })
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src', 'srcdoc', 'data-multiplayer'],
  })
  let socket: WebSocket | undefined,
    actor: string | undefined,
    opened = false,
    current: RealtimeFrame | undefined
  let seq = 0,
    retries = 0,
    timer = 0,
    last = 0,
    nextLane: number | undefined,
    sending = 0,
    lastMove = -Infinity
  function stop() {
    if (ctl.signal.aborted) return
    observer.disconnect()
    ctl.abort()
    clearTimeout(timer)
    clearTimeout(sending)
    socket?.close()
    port.close()
  }
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) stop()
    },
    { signal: ctl.signal },
  )
  const status = (value: RealtimeStatus) => port.postMessage({ status: value })
  async function open(input: RealtimeOpen) {
    if (!live()) return stop()
    try {
      actor ??= (await api<Identity>('/me', undefined, undefined, false, 3500, ctl.signal)).player?.id
      if (!actor) return status('login')
      const { ticket, shard } = await api<{ ticket: string; shard?: number }>(
        [path, channel, game, snapshot].join('/'),
        scope.channel === 'test' ? { token: scope.token } : {},
        actor,
        false,
        4000,
        ctl.signal,
      )
      if (!live()) return stop()
      const url = new URL('/api/v1/player' + path, location.origin)
      if (shard === 1) url.searchParams.set('shard', '1')
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      const ws = (socket = new WebSocket(url.href))
      timer = window.setTimeout(() => ws.close(), 6000)
      ws.onopen = () => {
        if (live()) ws.send(JSON.stringify({ ticket, open: input }))
      }
      ws.onmessage = (event) => {
        if (!live()) return stop()
        clearTimeout(timer)
        const message = JSON.parse(event.data)
        if (message.frame) current = message.frame
        port.postMessage(message)
      }
      ws.onclose = (e) => {
        clearTimeout(timer)
        if (!live() || current?.phase === 'ended' || e.code === 1000) return
        if (e.code === 4404 || e.code === 4409) return status('missing')
        if (e.code === 4429) return status('busy')
        if (e.code === 4403 || ++retries > 3) return status('unavailable')
        status('reconnecting')
        const retry: RealtimeOpen = current
          ? { action: current.you ? 'join' : 'watch', code: current.code }
          : input
        timer = window.setTimeout(() => void open(retry), retries * 500 + Math.random() * 500)
      }
    } catch (e) {
      status(e instanceof ApiError && e.status === 401 ? 'login' : 'unavailable')
    }
  }
  function send(value: unknown) {
    if (live() && socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 2048)
      socket.send(JSON.stringify(value))
  }
  port.onmessage = ({ data }) => {
    if (!live() || data?.action === 'close') return stop()
    const action = data?.action
    if (!opened) {
      opened = true
      const query = new URLSearchParams(location.search),
        code = query.get('room')
      if (
        action === 'resume' &&
        validRealtimeCode(code) &&
        (scope.channel === 'test' ||
          location.pathname === '/p/' + game ||
          location.pathname === '/g/' + game ||
          query.get('game') === game)
      )
        void open({ action: query.get('watch') === '1' ? 'watch' : 'join', code })
      else if (action === 'match' || action === 'create' || action === 'resume') void open({ action })
      else if ((action === 'join' || action === 'watch') && validRealtimeCode(data.code))
        void open({ action, code: data.code })
      else status('invalid')
      return
    }
    if (!current || current.phase === 'ended') return
    if (action === 'move' && current.you && current.phase === 'playing' && validLane(data.lane)) {
      nextLane = data.lane
      if (!sending)
        sending = window.setTimeout(
          () => {
            sending = 0
            lastMove = performance.now()
            send({ action: 'move', seq: ++seq, lane: nextLane })
          },
          Math.max(0, Math.ceil(lastMove + 1000 / current.hz - performance.now())),
        )
      return
    }
    if (Date.now() - last < 250) return
    last = Date.now()
    if (action === 'invite') {
      const url = new URL(
        scope.channel === 'test'
          ? '/?playtest=' + scope.token
          : (channel === 'community' ? '/p/' : '/g/') + game,
        location.origin,
      )
      url.searchParams.set('room', current.code)
      if (data.watch) url.searchParams.set('watch', '1')
      invite(!!data.watch, url.href, ctl.signal)
    } else if (current.you && (action === 'start' || action === 'leave')) send({ action })
  }
  return stop
}
