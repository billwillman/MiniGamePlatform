import type { GameContext, ActionSource } from '@mini/contracts'
export type ActionEvent = { source: ActionSource; strength: number; column?: number }
export type Display = GameContext & {
  width: number
  height: number
  rotated: boolean
  pixelRatio: number
  reducedMotion: boolean
}
export function createDevice(changed: () => void, playing: () => boolean) {
  let context: GameContext = {
    language: 'zh-CN',
    gamepad: false,
    solo: true,
    offline: false,
    supported: true,
  }
  let paused = false
  let lastPulse = -1000
  let stopMotion: (() => void) | undefined
  let stopActions: (() => void) | undefined
  let revision = 0
  const client = {
    get display(): Display {
      const actual = innerWidth > innerHeight ? 'landscape' : 'portrait'
      return {
        ...context,
        width: innerWidth,
        height: innerHeight,
        pixelRatio: devicePixelRatio,
        rotated:
          !!context.orientation && context.orientation !== 'any' && context.orientation !== actual,
        reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      }
    },
    get capabilities() {
      return {
        tap: true,
        drag: true,
        gamepad: context.gamepad,
        pause: context.solo && playing(),
        motion: !!(
          context.inputs?.includes('motion') &&
          window.DeviceOrientationEvent &&
          isSecureContext
        ),
        haptic: !!(context.inputs?.includes('haptic') && navigator.vibrate),
        microphone: !!context.inputs?.includes('microphone') && !context.offline && isSecureContext,
        camera: !!context.inputs?.includes('camera') && !context.offline && isSecureContext,
      }
    },
    get paused() {
      return paused
    },
    setPaused(value: boolean) {
      if (typeof value !== 'boolean' || !client.capabilities.pause) return false
      if (value) {
        client.stopTilt()
        client.stopActions()
      }
      paused = value
      return true
    },
    vibrate() {
      if (!playing() || paused || !client.capabilities.haptic || performance.now() - lastPulse < 250)
        return false
      lastPulse = performance.now()
      try {
        return navigator.vibrate(16)
      } catch {
        return false
      }
    },
    // Never request permission at startup. Fall back if the host policy blocks motion.
    async tilt(onTilt: (x: number, y: number) => void) {
      if (!playing() || paused || !client.capabilities.motion) return false
      stopMotion?.()
      const generation = ++revision
      try {
        const api = DeviceOrientationEvent as typeof DeviceOrientationEvent & {
          requestPermission?: () => Promise<string>
        }
        if (api.requestPermission && (await api.requestPermission()) !== 'granted') return false
        if (generation !== revision || !playing() || paused) return false
        return await new Promise<boolean>((resolve) => {
          let last = -100
          const axis = (v: number) => Math.round(Math.max(-1, Math.min(1, v / 45)) * 20) / 20
          function sample(e: DeviceOrientationEvent) {
            if (e.gamma === null || e.beta === null || performance.now() - last < 50) return
            last = performance.now()
            clearTimeout(timer)
            resolve(true)
            onTilt(axis(e.gamma), axis(e.beta))
          }
          const stop = () => {
            clearTimeout(timer)
            window.removeEventListener('deviceorientation', sample)
            stopMotion = undefined
            resolve(false)
          }
          const timer = window.setTimeout(stop, 1000)
          stopMotion = stop
          window.addEventListener('deviceorientation', sample)
        })
      } catch {
        return false
      }
    },
    stopTilt() {
      revision++
      stopMotion?.()
    },
    // The host alone retains the stream, only a threshold crossing is exposed to games.
    async actions(
      source: ActionSource,
      onAction: (event: ActionEvent) => void,
      onStop?: () => void,
    ): Promise<boolean> {
      if (!playing() || paused || !client.capabilities[source] || parent === window) return false
      stopActions?.()
      return new Promise<boolean>((resolve) => {
        const { port1, port2 } = new MessageChannel()
        let active = false
        function stop() {
          if (stopActions !== stop) return
          clearTimeout(timer)
          port1.postMessage('stop')
          port1.close()
          stopActions = undefined
          resolve(false)
          if (active) onStop?.()
        }
        stopActions = stop
        const timer = window.setTimeout(stop, 20000)
        port1.onmessage = ({ data }) => {
          if (stopActions !== stop) return
          if (data === 'ready') {
            clearTimeout(timer)
            active = true
            resolve(true)
          } else if (data === 'action' && active) onAction({ source, strength: 1 })
          else if (
            data?.type === 'action' &&
            active &&
            Number.isFinite(data.strength) &&
            data.strength >= 0 &&
            data.strength <= 1
          )
            onAction({
              source,
              strength: data.strength,
              ...(source === 'camera' &&
              Number.isInteger(data.column) &&
              data.column >= 0 &&
              data.column < 5
                ? { column: data.column }
                : {}),
            })
          else stop()
        }
        parent.postMessage({ type: 'flipplay.actions', version: 1, source, features: true }, '*', [
          port2,
        ])
      })
    },
    stopActions() {
      stopActions?.()
    },
  }
  function reset() {
    client.stopActions()
    client.stopTilt()
    paused = false
  }
  return {
    client,
    changed,
    reset,
    configure(next: GameContext | undefined, restart: boolean) {
      if (restart) reset()
      if (next) {
        context = next
        changed()
      }
    },
  }
}
export type DeviceClient = ReturnType<typeof createDevice>['client']
