import { requestId as newRequestId } from '@mini/web-shared'
import { gameRoot } from '@mini/web-shared'
import type { Identity, RallyClientAction, RallyFrame, RallyScope, RallyStatus } from '@mini/contracts'
import { api, ApiError } from './player-api'
import './multiplayer.css'
import { installActions } from './actions'
import { connectRealtime } from './realtime'

const validCode = (v: unknown): v is string => typeof v === 'string' && /^[2-9A-HJ-NP-Z]{10}$/.test(v)
function invitation(watch: boolean, url: string, signal: AbortSignal) {
  if (document.querySelector('dialog[open]')) return
  const dialog = document.createElement('dialog'),
    title = document.createElement('strong'),
    input = document.createElement('input'),
    copy = document.createElement('button'),
    close = document.createElement('button')
  dialog.className = 'rally-share'
  title.textContent = watch ? '邀请好友旁观' : '邀请好友加入'
  input.value = url
  input.readOnly = true
  input.setAttribute('aria-label', '房间链接')
  input.onclick = () => input.select()
  close.textContent = '关闭'
  close.onclick = () => dialog.close()
  copy.textContent = '复制链接'
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(url)
      copy.textContent = '已复制'
    } catch {
      input.focus()
      input.select()
      copy.textContent = '请手动复制'
    }
  }
  const remove = () => dialog.remove()
  dialog.onclose = () => {
    signal.removeEventListener('abort', remove)
    remove()
  }
  signal.addEventListener('abort', remove, { once: true })
  dialog.append(title, input, copy, close)
  document.body.append(dialog)
  dialog.showModal()
}
function scopeOf(frame: HTMLIFrameElement): RallyScope | undefined {
  if (!frame.isConnected || !frame.hasAttribute('data-multiplayer') || frame.hasAttribute('srcdoc'))
    return
  const source = new URL(frame.src)
  const match = /^\/(games|community)\/([a-z0-9-]+)\/([a-z0-9-]+)\/$/.exec(source.pathname)
  if (!match) return
  const [, folder, game, snapshot] = match
  if (gameRoot(game, snapshot, 2).replace('/games/', '/' + folder + '/') !== frame.src) return
  return { channel: folder === 'community' ? 'community' : 'recommended', game, snapshot }
}

// No user/session identifiers enter the sandbox. All URLs originate in the trusted host.
export function installMultiplayer() {
  if (import.meta.env.VITE_P39 === '1') installActions()
  let disconnect: (() => void) | undefined
  let lastOpen = 0
  window.addEventListener('message', (event) => {
    const realtime = import.meta.env.VITE_P39 === '1' && event.data?.type === 'flipplay.realtime'
    if (
      (!realtime && event.data?.type !== 'flipplay.multiplayer') ||
      event.data.version !== 1 ||
      event.ports.length !== 1
    )
      return
    const frame = [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-multiplayer]')].find(
      (f) => f.contentWindow === event.source,
    )
    const scope = frame && scopeOf(frame)
    if (!frame || !scope) return
    const port = event.ports[0]
    if (Date.now() - lastOpen < 250) {
      port.postMessage({ status: 'busy' })
      port.close()
      return
    }
    lastOpen = Date.now()
    disconnect?.()
    disconnect = realtime ? connectRealtime(frame, scope, port, invitation) : connect(frame, scope, port)
  })
  window.addEventListener('pagehide', () => disconnect?.())
}
function connect(frame: HTMLIFrameElement, scope: RallyScope, port: MessagePort) {
  const { game, channel, snapshot } = scope
  const root = '/rooms/releases/' + channel + '/' + game + '/' + snapshot
  const href = frame.src
  const live = () => !controller.signal.aborted && frame.src === href && !!scopeOf(frame)
  const controller = new AbortController()
  const observer = new MutationObserver(() => {
    if (!live()) shutdown()
  })
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src', 'srcdoc', 'data-multiplayer'],
  })
  let current: RallyFrame | undefined, stream: EventSource | undefined, actor: string | undefined
  let busy = false,
    pending = false,
    watching = false,
    opened = false,
    timer = 0,
    last = 0
  const notify = (status: RallyStatus, state?: RallyFrame, invite?: string) =>
    port.postMessage({ status, frame: state, invite })
  const request = <T>(path = '', body?: unknown) =>
    api<T>(root + path, body, actor, false, 5500, controller.signal)
  const stop = () => {
    stream?.close()
    stream = undefined
    window.clearTimeout(timer)
  }
  function shutdown() {
    observer.disconnect()
    controller.abort()
    stop()
    notify('closed')
    port.close()
  }
  function later(ms: number) {
    clearTimeout(timer)
    if (!document.hidden) timer = window.setTimeout(sync, ms)
  }
  function listen() {
    stop()
    if (document.hidden || !current || current.phase === 'ended') return
    later(15000 + Math.random() * 2500)
    if (!('EventSource' in window)) {
      later(3500)
      return
    }
    const events = new EventSource('/api/v1/player' + root + '/' + current.code + '/events')
    stream = events
    events.onmessage = (e) => {
      if (events === stream && (+e.data === 0 || +e.data > (current?.revision ?? 0))) void sync()
    }
    events.onerror = () => {
      if (stream !== events) return
      stop()
      later(2700 + Math.random() * 1500)
    }
  }
  function accept(state: RallyFrame | null) {
    if (!live()) return shutdown()
    if (!state) {
      notify('lobby')
      return
    }
    current = watching ? { ...state, you: 0 } : state
    notify('ready', current)
    if (state.phase === 'ended') stop()
    else if (!stream) listen()
    else later(15000 + Math.random() * 2500)
  }
  function failure(err: unknown) {
    if (!live()) return
    const status = err instanceof ApiError ? err.status : 0
    if (status === 401 || status === 403 || status === 404) {
      stop()
      notify(status === 401 ? 'login' : status === 404 ? 'missing' : 'unavailable')
    } else if (status === 409) {
      notify('stale')
      pending = !!current
    } else if (status === 400 || status === 422) notify('invalid')
    else if (current) {
      notify('reconnecting')
      later(2200 + Math.random() * 1800)
    } else notify('unavailable')
  }
  function done() {
    busy = false
    if (pending && live()) {
      pending = false
      void sync()
    }
  }
  async function sync() {
    if (!live() || document.hidden || !current || current.phase === 'ended') return
    if (busy) {
      pending = true
      return
    }
    busy = true
    try {
      accept(await request<RallyFrame>('/' + current.code))
    } catch (err) {
      failure(err)
    } finally {
      done()
    }
  }
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) stop()
      else void sync()
    },
    { signal: controller.signal },
  )
  window.addEventListener('online', sync, { signal: controller.signal })
  async function enter(input: RallyClientAction) {
    actor = (await api<Identity>('/me', undefined, undefined, false, 3500, controller.signal)).player?.id
    if (!actor) {
      notify('login')
      return
    }
    if (!live()) return
    const query = new URLSearchParams(location.search)
    const invited = query.get('room')
    if (input.action === 'resume') {
      if (
        validCode(invited) &&
        (location.pathname === '/p/' + game ||
          location.pathname === '/g/' + game ||
          query.get('game') === game)
      ) {
        input = { action: query.get('watch') === '1' ? 'watch' : 'join', code: invited }
      } else {
        accept(await request<RallyFrame | null>())
        return
      }
    }
    if (input.action === 'watch' && validCode(input.code)) {
      watching = true
      accept(await request<RallyFrame>('/' + input.code))
    } else if (
      input.action === 'create' ||
      input.action === 'match' ||
      (input.action === 'join' && validCode(input.code))
    ) {
      const body = {
        action: input.action,
        nonce: newRequestId(),
        code: input.action === 'join' ? input.code : undefined,
      }
      accept(await request<RallyFrame>('', body))
    } else notify('invalid')
  }
  port.onmessage = async ({ data }: MessageEvent<RallyClientAction>) => {
    if (!live() || data?.action === 'close') return shutdown()
    if (!data || Date.now() - last < 90) return
    last = Date.now()
    if (busy) {
      notify('busy')
      return
    }
    busy = true
    try {
      if (!opened) {
        opened = true
        notify('connecting')
        await enter(data)
        return
      }
      if (!current || current.phase === 'ended') return
      if (data.action === 'invite') {
        const url = new URL((channel === 'community' ? '/p/' : '/g/') + game, location.origin)
        url.searchParams.set('room', current.code)
        if (data.watch) url.searchParams.set('watch', '1')
        invitation(!!data.watch, url.href, controller.signal)
        notify('ready', undefined, url.href)
      } else if (
        data.action === 'bid' &&
        current.you &&
        Number.isInteger(data.amount) &&
        Number.isInteger(data.round)
      ) {
        accept(
          await request<RallyFrame>('/' + current.code, {
            action: 'bid',
            amount: data.amount,
            round: data.round,
          }),
        )
      } else if (data.action === 'leave' && current.you && Number.isInteger(data.revision)) {
        accept(
          await request<RallyFrame>('/' + current.code, { action: 'leave', revision: data.revision }),
        )
      } else notify('invalid')
    } catch (err) {
      failure(err)
    } finally {
      done()
    }
  }
  return shutdown
}
