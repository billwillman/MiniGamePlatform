import type { Point } from '@mini/contracts'
export type Controller = {
  isPlaying: () => boolean
  switchBy: (delta: number) => void
  play: (tap?: Point) => void
  input: (phase: 'down' | 'move' | 'up', point: Point) => void
}
export function attachGesture(area: HTMLElement, controller: Controller) {
  let start: { id: number; x: number; y: number; playing: boolean } | undefined
  let wheelAt = -Infinity
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  function point(e: PointerEvent) {
    const r = area.getBoundingClientRect()
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }
  }
  area.onpointerdown = (e) => {
    if (start || e.button !== 0) return
    area.setPointerCapture(e.pointerId)
    start = { id: e.pointerId, x: e.clientX, y: e.clientY, playing: controller.isPlaying() }
    if (start.playing) controller.input('down', point(e))
  }
  area.onpointermove = (e) => {
    if (start?.id === e.pointerId && start.playing) controller.input('move', point(e))
  }
  area.onpointerup = (e) => {
    if (!start || start.id !== e.pointerId) return
    const { x, y, playing } = start
    start = undefined
    const dx = e.clientX - x,
      dy = e.clientY - y
    if (playing) controller.input('up', point(e))
    else if (Math.abs(dy) > 38 && Math.abs(dy) > Math.abs(dx)) controller.switchBy(dy < 0 ? 1 : -1)
    else if (Math.hypot(dx, dy) < 14) controller.play(point(e))
  }
  area.onlostpointercapture = (e) => {
    if (start?.id === e.pointerId) {
      if (start.playing) controller.input('up', point(e))
      start = undefined
    }
  }
  area.addEventListener(
    'wheel',
    (e) => {
      if (controller.isPlaying() || Math.abs(e.deltaY) < 4 || e.ctrlKey) return
      e.preventDefault()
      const now = performance.now()
      if (now - wheelAt > 330) controller.switchBy(Math.sign(e.deltaY))
      wheelAt = now
    },
    { passive: false },
  )
  return function cancelGesture() {
    if (start?.playing) controller.input('up', { x: 0.5, y: 0.5 })
    if (start && area.hasPointerCapture(start.id)) area.releasePointerCapture(start.id)
    start = undefined
  }
}
