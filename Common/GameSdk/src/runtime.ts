import { createDevice, type DeviceClient, type Display } from './device'
import {
  isHello,
  readCommand,
  type GameEvent,
  type GamepadState,
  type Preference,
  type Renderer,
  type RenderReason,
  type RunMode,
  type Point,
  type Envelope,
} from '@mini/contracts'
import { createPlatform, type PlatformClient } from './platform'
import './surface.css'

export type RunState = {
  mode: RunMode
  muted: boolean
  fresh: boolean
  started: boolean
  timed: boolean
}
export type Game = {
  run?(state: RunState): void
  display?(state: Display): void
  gamepad?(state: GamepadState): void
  selectRenderer?(choice: Preference): void
  visibleBottom?(fraction: number): void
  draw(dt: number, demo: boolean): number
  input(phase: 'down' | 'move' | 'up', point: Point): void
  reset(): void
  progress?: {
    begin(saved?: string): void
    checkpoint(): string
    finished?(): boolean
  }
  dispose?(): void
}

export function start(
  factory: (
    canvas: HTMLCanvasElement,
    tone: (note: number) => void,
    report: (active: Renderer, reason: RenderReason) => void,
    platform: PlatformClient,
    device: DeviceClient,
  ) => Game | Promise<Game>,
) {
  const canvas = document.querySelector('canvas')!
  let port: MessagePort | undefined
  let session = ''
  let game: Game | undefined
  let frame = 0,
    last = 0,
    lastState = 0,
    previous = -1
  let mode: RunMode = 'pause',
    muted = true
  let disposed = false
  let remaining: number | undefined,
    seconds = -1
  let attempt = '',
    lastSave = 0
  let cloud = false,
    connected = false
  const platform = createPlatform((requestId, request) =>
    send({ type: 'platform', attempt, requestId, request }),
  )
  const device = createDevice(
    () => game?.display?.(device.client.display),
    () => mode === 'play' && !disposed && remaining === undefined,
  )
  function send(body: GameEvent) {
    port?.postMessage({ version: 1, session, body } satisfies Envelope<GameEvent>)
  }
  let sample: number[] | undefined
  let lastDraw = 0,
    lastBatch = 0
  function flush() {
    if (sample?.length) {
      send({ type: 'frames', intervals: sample })
      sample = []
    }
    lastDraw = lastBatch = 0
  }
  function viewport() {
    device.changed()
    send({ type: 'viewport', width: innerWidth, height: innerHeight })
  }
  function pause() {
    if (sample) flush()
    cancelAnimationFrame(frame)
    frame = 0
    last = 0
    platform.activate(false)
    if (mode === 'play') game?.input('up', { x: 0.5, y: 0.5 })
    releasePad()
    device.reset()
    mode = 'pause'
    game?.run?.({ mode, muted: true, fresh: false, started: false, timed: remaining !== undefined })
  }
  function releasePad() {
    if (connected) game?.gamepad?.({ connected: false, axes: [], buttons: [] })
    connected = false
  }
  function dispose() {
    if (disposed) return
    disposed = true
    platform.close()
    pause()
    game?.dispose?.()
    window.removeEventListener('resize', viewport)
    port?.close()
    window.removeEventListener('message', connect)
  }
  function fail(code: 'graphics' | 'runtime') {
    send({ type: 'error', code })
    dispose()
  }
  function render(now: number) {
    if (!game || mode === 'pause' || disposed) return
    try {
      if (device.client.paused) {
        if (now - lastState >= 800) {
          send({ type: 'state', mode, score: Math.max(0, previous) })
          lastState = now
        }
        last = 0
        frame = requestAnimationFrame(render)
        return
      }
      const step = last ? Math.max(0, Math.min(now - last, 60)) : 0
      const dt = remaining === undefined ? step : Math.min(step, remaining)
      const score = game.draw(dt / 1000, mode === 'demo')
      if (sample && mode === 'play') {
        if (lastDraw && now > lastDraw && now - lastDraw <= 60000) sample.push(now - lastDraw)
        if (!lastBatch) lastBatch = now
        if (sample.length && (sample.length >= 240 || now - lastBatch >= 1000)) {
          send({ type: 'frames', intervals: sample })
          sample = []
          lastBatch = now
        }
        lastDraw = now
      }
      if (mode === 'play' && remaining !== undefined) {
        remaining = Math.max(0, remaining - dt)
        const left = Math.ceil(remaining / 1000)
        if (left !== seconds || !left) {
          seconds = left
          send({ type: 'challenge', attempt, score, remainingMs: Math.ceil(remaining) })
        }
        if (!left) {
          pause()
          return
        }
      } else if (mode === 'play' && attempt && game.progress) {
        const finished = game.progress.finished?.() === true
        if (finished || score !== previous || now - lastSave >= 500) {
          send({ type: 'checkpoint', attempt, score, finished, data: game.progress.checkpoint() })
          lastSave = now
          if (finished) {
            platform.close()
            attempt = ''
          }
        }
      }
      last = now
      if (score !== previous || now - lastState >= 800) {
        previous = score
        lastState = now
        send({ type: 'state', mode, score })
      }
      frame = requestAnimationFrame(render)
    } catch {
      fail('runtime')
    }
  }
  async function connect(event: MessageEvent) {
    if (port || disposed || event.source !== parent || !event.ports[0] || !isHello(event.data)) return
    session = event.data.session
    port = event.ports[0]
    viewport()
    window.addEventListener('resize', viewport)
    window.removeEventListener('message', connect)
    try {
      game = await factory(
        canvas,
        (note) => {
          if (mode !== 'pause' && !muted) send({ type: 'tone', note })
        },
        (active, reason) => send({ type: 'renderer', active, reason }),
        platform.client,
        device.client,
      )
      if (disposed) {
        game.dispose?.()
        return
      }
      game.draw(0, true)
    } catch {
      fail('graphics')
      return
    }
    port.onmessage = ({ data }) => {
      if (!game || disposed) return
      const cmd = readCommand(data, session)
      if (!cmd) return
      if (cmd.type === 'dispose') {
        dispose()
        return
      }
      if (cmd.type === 'platform') {
        if (cmd.attempt === attempt) platform.settle(cmd.requestId, cmd.result)
        return
      }
      if (cmd.type === 'gamepad') {
        if (mode === 'play' && cmd.attempt === attempt) {
          connected = cmd.state.connected
          game.gamepad?.(cmd.state)
        }
        return
      }
      if (cmd.type === 'input') {
        if (mode === 'play') game.input(cmd.phase, cmd.point)
        return
      }
      device.configure(cmd.context, cmd.mode !== 'play' || !!cmd.attempt)
      muted = cmd.muted
      if (cmd.mode === 'pause') {
        pause()
        return
      }
      if (cmd.measure && cmd.mode === 'play') {
        if (!sample || cmd.attempt) {
          sample = []
          lastDraw = lastBatch = 0
        }
      } else if (sample) {
        flush()
        sample = undefined
      }
      game.selectRenderer?.(cmd.renderer ?? 'auto')
      game.visibleBottom?.(cmd.mode === 'demo' ? (cmd.visibleBottom ?? 1) : 1)
      if (cmd.fresh) {
        game.reset()
        last = 0
      }
      if (cmd.mode === 'demo' || cmd.attempt) {
        releasePad()
        platform.close()
        cloud = !!cmd.attempt && cmd.sdk === 2 && cmd.challengeMs === undefined
        remaining = cmd.challengeMs
        seconds = -1
      }
      if (cmd.mode === 'demo') attempt = ''
      mode = cmd.mode
      platform.activate(mode === 'play' && cloud && !!(cmd.attempt || attempt))
      if (cmd.attempt) {
        attempt = cmd.attempt
        game.progress?.begin(cmd.restore)
      }
      game.run?.({
        mode,
        muted,
        fresh: cmd.fresh,
        started: !!cmd.attempt,
        timed: remaining !== undefined,
      })
      if (cmd.tap && mode === 'play') {
        game.input('down', cmd.tap)
        game.input('up', cmd.tap)
      }
      previous = -1
      if (!frame) frame = requestAnimationFrame(render)
    }
    send({ type: 'ready', challenge: true, progress: !!game.progress, sdk: 2 })
  }
  window.addEventListener('message', connect)
  window.addEventListener('pagehide', dispose, { once: true })
  window.addEventListener('error', () => fail('runtime'))
}
