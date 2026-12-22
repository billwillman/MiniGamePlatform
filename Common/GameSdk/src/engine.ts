import type { DeviceClient } from './device'
import { readPlatformRequest } from '@mini/contracts'
import type { PlatformClient } from './platform'
import { start } from './runtime'

type Listener = (message: string) => void

/** Install synchronously in the export template. The engine connects once, when ready. */
export function installEngine() {
  let score = 0,
    round = 0,
    client: PlatformClient | undefined,
    device: DeviceClient | undefined
  let listener: Listener | undefined
  let ready!: () => void
  const attached = new Promise<void>((resolve) => {
    ready = resolve
  })
  const emit = (message: unknown) => listener?.(JSON.stringify(message))
  start(async (_canvas, _tone, _renderer, platform, controls) => {
    device = controls
    client = platform
    await attached
    return {
      draw: () => score,
      display(state) {
        emit({ type: 'display', ...state })
      },
      input(phase, point) {
        emit({ type: 'input', phase, ...point })
      },
      gamepad(state) {
        emit({ type: 'gamepad', ...state })
      },
      reset() {
        score = 0
      },
      run(state) {
        if (state.started || state.mode === 'demo') round++
        emit({ type: 'run', ...state, available: platform.available })
      },
      dispose() {
        round++
        emit({ type: 'dispose' })
        listener = undefined
      },
    }
  })
  return {
    attach(receive: Listener) {
      if (listener) throw new Error('Engine already attached')
      listener = receive
      ready()
    },
    pause(enabled: boolean) {
      return device?.setPaused(enabled) ?? false
    },
    async actions(source: 'camera' | 'microphone') {
      return (
        (await device?.actions(
          source,
          (event) => emit({ type: 'action', ...event }),
          () => emit({ type: 'action-stop', source }),
        )) ?? false
      )
    },
    stopActions() {
      device?.stopActions()
    },
    setScore(value: number) {
      if (Number.isInteger(value) && value >= 0 && value <= 2147483647) score = value
    },
    request(id: number, json: string) {
      if (!Number.isSafeInteger(id)) return
      let request
      try {
        if (typeof json === 'string' && json.length <= 512)
          request = readPlatformRequest(JSON.parse(json))
      } catch {
        /* Invalid calls still receive a correlated response. */
      }
      if (!request || !client) {
        emit({
          type: 'result',
          id,
          result: { kind: 'error', code: request ? 'unavailable' : 'invalid' },
        })
        return
      }
      const pending = round
      void client.call(request).then((result) => {
        if (pending === round) emit({ type: 'result', id, result })
      })
    },
  }
}
export { connectMultiplayer } from './multiplayer'
export { connectRealtime } from './realtime'
