import { GameSession, Sound } from '@mini/web-shared'
import type { GameManifest } from '@mini/contracts'

// Isolated, stateless harness. No login or platform operations are attached.
const stage = document.querySelector('main')!
let session: GameSession,
  resumed = false
Object.assign(window, {
  trialStart(game: GameManifest & { url: string }) {
    const start = performance.now()
    session = new GameSession(stage, game, new Sound(), {
      change(state, reason) {
        if (state === 'error') stage.dataset.error = reason || '启动失败'
        if (state === 'demo') stage.dataset.ready = String(Math.round(performance.now() - start))
      },
      score() {},
      drawn() {
        if (resumed) stage.dataset.resumed = '1'
        else if (!stage.dataset.drawn)
          stage.dataset.drawn = String(Math.round(performance.now() - start))
      },
    })
    stage.onpointerdown = () => session.play({ x: 0.5, y: 0.5 })
    stage.onpointerup = () => session.input('up', { x: 0.5, y: 0.5 })
  },
  trialPause(paused: boolean) {
    resumed = !paused
    session.sync(paused)
  },
})
