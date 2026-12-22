import type { GamepadState } from '@mini/contracts'
/** Return actions in the game's own vocabulary, without synthesizing DOM key events. */
export function mapGamepad(state: GamepadState, overrides: Record<number, string> = {}): string[] {
  if (!state.connected) return []
  const mapping: Record<number, string> = {
    0: 'Space',
    1: 'Enter',
    12: 'ArrowUp',
    13: 'ArrowDown',
    14: 'ArrowLeft',
    15: 'ArrowRight',
    ...overrides,
  }
  const active = new Set<string>()
  const add = (i: number) => {
    if (mapping[i]) active.add(mapping[i])
  }
  state.buttons.forEach((strength, i) => {
    if (strength > 0.5) add(i)
  })
  const [x = 0, y = 0] = state.axes
  if (Math.abs(x) > 0.45) add(x < 0 ? 14 : 15)
  if (Math.abs(y) > 0.45) add(y < 0 ? 12 : 13)
  return [...active]
}
