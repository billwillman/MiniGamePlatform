import type { GamepadState } from '@mini/contracts'

// Poll on the player origin, never grant gamepad permission to a sandbox.
// Expose only standard mapped controls and only send changes.
export function watchGamepad(send: (state: GamepadState) => void) {
  let timer = 0,
    last = ''
  const sample = () => {
    let pad: Gamepad | undefined
    try {
      pad = Array.from(navigator.getGamepads()).find(
        (p): p is Gamepad => !!p?.connected && p.mapping === 'standard',
      )
    } catch {
      return // Unsupported or disabled by browser policy. Keep touch input working.
    }
    if (pad) {
      const state: GamepadState = {
        connected: true,
        axes: pad.axes.slice(0, 4).map((n) => (Math.abs(n) < 0.15 ? 0 : Math.round(n * 100) / 100)),
        buttons: pad.buttons.slice(0, 17).map((b) => Math.round(b.value * 100) / 100),
      }
      const key = JSON.stringify(state)
      if (key !== last) send(state)
      last = key
    } else if (last) {
      send({ connected: false, axes: [], buttons: [] })
      last = ''
    }
    timer = window.setTimeout(sample, pad ? 16 : 500)
  }
  sample()
  return () => clearTimeout(timer)
}
