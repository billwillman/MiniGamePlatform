import type { RoomCommand, RoomState } from '@mini/contracts'
import { api, ApiError } from './player-api'

// Only invalidation hints travel on the stream. A reconnect always reads a full snapshot.
export function followRoom(
  initial: RoomState,
  actor: string,
  paint: (r: RoomState, remaining: () => number) => void,
  network: (ok: boolean) => void,
  fail: (error: Error) => void,
) {
  const path = '/rooms/' + initial.code
  const abort = new AbortController()
  const { signal } = abort
  let source: EventSource | undefined,
    poll = 0,
    retry = 0,
    stagger = 0,
    failures = 0,
    loading = false,
    queued = false
  let latest = 0,
    end = 0,
    done = false,
    writing = false
  function disconnect() {
    window.clearTimeout(retry)
    window.clearTimeout(stagger)
    stagger = 0
    window.clearTimeout(poll)
    source?.close()
    source = undefined
  }
  function accept(state: RoomState) {
    if (signal.aborted || state.revision < latest) return
    done = state.phase === 'ended'
    end = performance.now() + state.deadline - state.serverTime
    if (state.revision !== latest) {
      latest = state.revision
      paint(state, () => Math.max(0, Math.ceil((end - performance.now()) / 1000)))
    }
    failures = 0
    network(true)
    window.clearTimeout(poll)
    if (done) disconnect()
    else if (!document.hidden) {
      const fallback = source?.readyState === 1 ? 18000 : 3000
      poll = window.setTimeout(
        refresh,
        Math.max(300, Math.min(fallback + Math.random() * 700, end - performance.now() + 100)),
      )
    }
  }
  function error(e: unknown) {
    if (signal.aborted || done) return
    if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
      stop()
      fail(e)
      return
    }
    network(false)
    clearTimeout(poll)
    if (!document.hidden)
      poll = window.setTimeout(
        refresh,
        Math.min(12000, 800 * 2 ** Math.min(4, failures++)) + Math.random() * 500,
      )
  }
  async function refresh() {
    if (done || signal.aborted || document.hidden) return
    if (loading) {
      queued = true
      return
    }
    loading = true
    try {
      accept(await api<RoomState>(path, undefined, actor, false, 6000, signal))
    } catch (e) {
      error(e)
    } finally {
      loading = false
      if (queued) {
        queued = false
        void refresh()
      }
    }
  }
  let attempts = 0
  function connect() {
    disconnect()
    if (signal.aborted || done || document.hidden) return
    if (!navigator.onLine) {
      network(false)
      return
    }
    void refresh()
    if (!window.EventSource) return
    const active = (source = new EventSource('/api/v1/player' + path + '/events'))
    active.onmessage = (e) => {
      if (active !== source) return
      attempts = 0
      const revision = Number(e.data)
      if (revision > 0 && revision <= latest) return
      // Avoid synchronising a crowd of spectators on the same read burst.
      if (initial.you || !revision) void refresh()
      else if (!stagger)
        stagger = window.setTimeout(() => {
          stagger = 0
          void refresh()
        }, Math.random() * 220)
    }
    active.onerror = () => {
      if (active !== source) return
      active.close()
      source = undefined
      void refresh()
      retry = window.setTimeout(
        connect,
        Math.min(20000, 1000 * 2 ** Math.min(5, attempts++)) + Math.random() * 800,
      )
    }
  }
  function stop() {
    disconnect()
    abort.abort()
  }
  async function send(command: RoomCommand) {
    if (writing || done || signal.aborted || latest !== command.revision) return
    writing = true
    try {
      accept(await api<RoomState>(path, command, actor, false, 6000, signal))
    } catch (e) {
      if (!signal.aborted) {
        await refresh()
        if (latest === command.revision) throw e
      }
    } finally {
      writing = false
    }
  }
  document.addEventListener('visibilitychange', connect, { signal })
  window.addEventListener('online', connect, { signal })
  window.addEventListener('offline', connect, { signal })
  window.addEventListener('pageshow', connect, { signal })
  window.addEventListener('pagehide', disconnect, { signal })
  accept(initial)
  connect()
  return { send, stop }
}
