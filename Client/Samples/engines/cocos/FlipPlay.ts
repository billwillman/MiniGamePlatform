// Import from a persistent Cocos Creator component. Wire the supplied hooks to
// director, AudioSource and Label, keeping editor dependencies outside this adapter.
type Hooks = {
  pause: (paused: boolean) => void
  mute: (muted: boolean) => void
  points: (value: number) => void
  result: (id: number, value: unknown) => void
}
type Bridge = {
  attach(listener: (json: string) => void): void
  setScore(score: number): void
  request(id: number, json: string): void
}

export function attachFlipPlay(hooks: Hooks) {
  const bridge = (window as Window & { FlipGame?: Bridge }).FlipGame
  let active = false,
    held = false,
    points = 0,
    elapsed = 0
  function tap() {
    if (!bridge || !active || points >= 3) return
    bridge.setScore(++points)
    hooks.points(points)
    if (points === 3) {
      bridge.request(1, JSON.stringify({ kind: 'score', board: 'taps', score: points }))
      bridge.request(
        2,
        JSON.stringify({
          kind: 'level',
          level: 'trial',
          passed: true,
          durationMs: Math.max(1, Math.round(elapsed)),
        }),
      )
    }
  }
  bridge?.attach((json) => {
    const message = JSON.parse(json)
    switch (message.type) {
      case 'run':
        active = message.mode === 'play'
        hooks.pause(message.mode === 'pause')
        hooks.mute(message.muted)
        if (message.started || message.fresh) {
          elapsed = points = 0
          held = false
          hooks.points(0)
        }
        break
      case 'input':
        if (message.phase === 'down') tap()
        break
      case 'gamepad': {
        const down = message.connected && message.buttons[0] > 0.5
        if (down && !held) tap()
        held = down
        break
      }
      case 'result':
        hooks.result(message.id, message.result)
        break
      case 'dispose':
        active = false
        break
    }
  })
  return (dt: number) => {
    if (active) elapsed += dt * 1000
  }
}
