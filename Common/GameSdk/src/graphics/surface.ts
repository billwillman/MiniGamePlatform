import { renderers, type Preference, type Renderer, type RenderReason } from '@mini/contracts'

export type RenderSurface = {
  draw(width: number, height: number, seconds: number): void
  dispose(): void
}
export type RendererFactory = (
  canvas: HTMLCanvasElement,
  lost: () => void,
  signal: AbortSignal,
) => RenderSurface | Promise<RenderSurface>
type Backends = Partial<Record<Renderer, RendererFactory>> & {
  canvas2d: (canvas: HTMLCanvasElement) => RenderSurface
}
type Slot = { kind: Renderer; node: HTMLCanvasElement; surface: RenderSurface }
const timeoutMs = 2000

// The poster doubles as the lowest-cost renderer. Standby frames never request a device.
export function createSurface(
  canvas: HTMLCanvasElement,
  backends: Backends,
  report: (active: Renderer, reason: RenderReason) => void,
) {
  const order = renderers.filter((k) => backends[k])
  let current: Slot = { kind: 'canvas2d', node: canvas, surface: backends.canvas2d(canvas) }
  current.node.dataset.renderer = current.kind
  let pending: AbortController | undefined,
    choice: Preference | undefined,
    disposed = false
  let w = 1,
    h = 1,
    t = 0

  function paint(slot: Slot) {
    if (slot.node.width !== w) slot.node.width = w
    if (slot.node.height !== h) slot.node.height = h
    slot.surface.draw(w, h, t)
  }
  function release(slot: Slot) {
    try {
      slot.surface.dispose()
    } finally {
      slot.node.width = slot.node.height = 1
    }
  }
  function lost(node: HTMLCanvasElement) {
    if (disposed || current.node !== node || current.kind === 'canvas2d') return
    const next = order.indexOf(current.kind) + 1
    const old = current
    const poster = canvas.cloneNode(false) as HTMLCanvasElement
    poster.dataset.renderer = 'canvas2d'
    current = { kind: 'canvas2d', node: poster, surface: backends.canvas2d(poster) }
    paint(current)
    old.node.replaceWith(poster)
    release(old)
    if (!pending) void choose(next, 'lost')
  }
  async function choose(start: number, reason: RenderReason, refresh = false) {
    pending?.abort()
    for (const kind of order.slice(start)) {
      if (disposed) return
      if (kind === current.kind && !refresh) {
        pending = undefined
        report(kind, reason)
        return
      }
      const request = (pending = new AbortController())
      const node = canvas.cloneNode(false) as HTMLCanvasElement
      node.dataset.renderer = kind
      node.width = w
      node.height = h
      let timedOut = false
      const timer = window.setTimeout(() => {
        timedOut = true
        request.abort()
      }, timeoutMs)
      const cancelled = new Promise<never>((_, reject) =>
        request.signal.addEventListener('abort', () => reject(Error('Cancelled')), { once: true }),
      )
      let candidate: Slot | undefined
      try {
        const result = Promise.resolve()
          .then(() =>
            backends[kind]!(
              node,
              () => {
                if (pending === request) request.abort()
                else lost(node)
              },
              request.signal,
            ),
          )
          .then((surface) => {
            if (request.signal.aborted) surface.dispose()
            return surface
          })
        const surface = await Promise.race([result, cancelled])
        candidate = { kind, node, surface }
        if (request.signal.aborted || disposed) throw Error('Stale renderer')
        paint(candidate)
        if (request.signal.aborted) throw Error('First frame lost')
      } catch {
        request.abort()
        if (candidate) release(candidate)
        if (disposed || pending !== request) return
        if (reason === 'initial') reason = timedOut ? 'timeout' : 'fallback'
        continue
      } finally {
        clearTimeout(timer)
      }
      const old = current
      current = candidate
      pending = undefined
      old.node.replaceWith(node)
      release(old)
      report(kind, reason)
      return
    }
  }
  return {
    select(pref: Preference) {
      if (disposed || pref === choice) return
      choice = pref
      const at = pref === 'auto' ? 0 : renderers.indexOf(pref)
      void choose(
        order.findIndex((k) => renderers.indexOf(k) >= at),
        'initial',
      )
    },
    draw(width: number, height: number, seconds: number) {
      // After rotation WebKit can keep drawing into a valid but invisible GL layer.
      // Recreate just that layer on an axis swap, preserving the session and input canvas.
      const rotate = (w - h) * (width - height) < 0
      // A resolution-tier change invalidates the compositor in the same way as rotation.
      const scaled =
        import.meta.env.VITE_P39 === '1' &&
        w > 1 &&
        h > 1 &&
        (Math.abs(width - w) > w * 0.04 || Math.abs(height - h) > h * 0.04)
      w = width
      h = height
      t = seconds
      if ((rotate || scaled) && !pending && (current.kind === 'webgl' || current.kind === 'webgl2')) {
        void choose(order.indexOf(current.kind), 'initial', true)
        return
      }
      try {
        paint(current)
      } catch (error) {
        if (current.kind === 'canvas2d') throw error
        lost(current.node)
      }
    },
    dispose() {
      disposed = true
      pending?.abort()
      pending = undefined
      release(current)
    },
  }
}
