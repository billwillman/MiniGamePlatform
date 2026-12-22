import { createSurface, start } from '@mini/game-sdk'
import { webgl } from './rendering/webgl'
import { webgpu } from './rendering/webgpu'
import { canvas2d } from './rendering/canvas'

function paintCar(c: CanvasRenderingContext2D, flash: number) {
  c.shadowBlur = flash > 0 ? 42 : 17
  c.shadowColor = flash > 0 ? '#fff' : '#ff157c'
  function shape(color: string, ...v: number[]) {
    c.beginPath()
    c.fillStyle = color
    for (let i = 0; i < v.length; i += 2) c.lineTo(v[i], v[i + 1])
    c.closePath()
    c.fill()
  }
  shape('#fa3493', -51, -2, -26, -25, 26, -25, 51, -2, 45, 16, -45, 16)
  c.shadowBlur = 0
  shape('#171444', -28, -20, 27, -20, 39, -5, -39, -5)
  shape('#6969fc', -24, -19, 24, -19, 29, -14, -31, -10)
  shape('#090c2a', -51, -1, 51, -1, 46, 20, -46, 20)
  c.fillStyle = '#22edff'
  c.fillRect(-39, 17, 78, 2)
  c.fillStyle = '#ffecdf'
  c.fillRect(-8, 5, 16, 6)
  for (const dir of [-1, 1]) {
    c.shadowBlur = 9
    c.shadowColor = '#ff1976'
    c.fillStyle = '#ff104b'
    c.fillRect(dir * 32 - 13, 3, 26, 7)
    c.fillStyle = '#ffd8df'
    c.fillRect(dir * 32 - 11, 4, 22, 2)
  }
}
function carAtlas() {
  const image = document.createElement('canvas')
  image.width = 512
  image.height = 192
  const ctx = image.getContext('2d')!
  for (let i = 0; i < 2; i++) {
    ctx.save()
    ctx.translate(128 + 256 * i, 96)
    ctx.scale(1.6, 1.6)
    paintCar(ctx, i)
    ctx.restore()
  }
  return image
}
start((canvas, tone, report) => {
  const single = import.meta.env.VITE_P50 === '1'
  let fused = false
  const race = single
    ? { atlas: carAtlas, nearest: false, focus: new Float32Array(4), pickup: new Float32Array(4), flash: 0 }
    : undefined
  const surface = createSurface(
    canvas,
    { webgpu, webgl2: webgl('webgl2', race), webgl: webgl('webgl'), canvas2d },
    (kind, reason) => {
      fused = single && kind === 'webgl2'
      report(kind, reason)
    },
  )
  const efficient = import.meta.env.VITE_P39 === '1'
  let sampleMs = 0,
    elapsed = 0,
    quality = 1,
    frames = 0,
    last = 0,
    paintedAt = -1
  const budget = matchMedia('(pointer:coarse)').matches ? 800000 : 1440000
  const overlay = document.createElement('canvas')
  document.body.append(overlay)
  Object.assign(overlay.style, { position: 'absolute', inset: '0', background: 'transparent' })
  const c = overlay.getContext('2d')!
  let bottom = 1
  let t = 0,
    lane = 0,
    car = 0,
    score = 0,
    count = 0,
    flash = 0
  const target = () => [0, -1, 1, 0, 1, -1][count % 6]
  return {
    selectRenderer: surface.select,
    visibleBottom(value) {
      bottom = value
    },
    input(phase, { x }) {
      if (phase === 'down') lane = Math.min(1, Math.max(-1, lane + (x > 0.5 ? 1 : -1)))
    },
    progress: {
      begin(saved) {
        score = flash = 0
        if (!saved) return
        const { race } = JSON.parse(saved)
        if (Array.isArray(race) && race.length === 5 && race.every(Number.isFinite)) {
          ;[t, lane, car, score, count] = race
        }
      },
      checkpoint: () => JSON.stringify({ race: [t, lane, car, score, count] }),
    },
    reset() {
      t = lane = car = score = count = flash = 0
    },
    draw(dt, demo) {
      const width = document.documentElement.clientWidth,
        height = document.documentElement.clientHeight
      const now = performance.now()
      const delta = now - last
      last = now
      if (efficient && delta > 0 && delta < 200 && dt > 0) {
        sampleMs += delta
        frames++
        if (sampleMs >= 1600) {
          const avg = sampleMs / frames
          // Require sustained headroom before raising the pixel budget again.
          elapsed = avg < 19 ? elapsed + sampleMs : 0
          if (single && avg > 30) quality = Math.min(quality, 0.34)
          else if (single && avg > 24) quality = Math.min(quality, 0.54)
          else if (avg > 36) quality = 0.72
          else if (avg > 23) quality = Math.min(quality, 0.86)
          else if (elapsed >= 6400) {
            quality = quality < 0.86 ? 0.86 : 1
            elapsed = 0
          }
          // Only the low-budget, high-density race canvas uses hard pixel edges.
          if (race) race.nearest = quality <= 0.54 && window.devicePixelRatio >= 2
          overlay.dataset.quality = String(quality)
          frames = sampleMs = 0
        }
        if (dt >= 0.0599 && delta > 60) dt = Math.min(0.15, delta / 1000)
      }
      if (!width || !height) return score
      const scale = Math.min(
        window.devicePixelRatio || 1,
        2,
        2048 / Math.max(width, height),
        Math.sqrt((budget * quality) / (width * height)),
      )
      const w = Math.max(1, Math.floor(width * scale)),
        h = Math.max(1, Math.floor(height * scale))
      const k = Math.min(w, h)
      // The pickup and vehicle only cover the lower part of the track. Keep a halo margin.
      const left = efficient ? Math.max(0, Math.floor(w / 2 - k * 0.47 - 12)) : 0
      const top = efficient ? Math.max(0, Math.floor(h * 0.455) - 50) : 0
      const ow = w - 2 * left,
        oh = h - top
      if (overlay.hidden !== fused) {
        overlay.hidden = fused
        overlay.style.display = fused ? 'none' : 'block'
        if (fused) overlay.width = overlay.height = 1
      }
      const resized = !fused && (overlay.width !== ow || overlay.height !== oh)
      if (resized) {
        overlay.width = ow
        overlay.height = oh
        overlay.style.left = (left / w) * 100 + '%'
        overlay.style.width = (ow / w) * 100 + '%'
        overlay.style.top = (top / h) * 100 + '%'
        overlay.style.height = (oh / h) * 100 + '%'
      }
      t += dt
      flash -= dt
      if (!fused && (quality === 1 || resized || paintedAt < 0 || now - paintedAt >= 32)) {
        surface.draw(w, h, t)
        paintedAt = now
      }
      const f = (t / 1.65) % 1
      if (demo) lane = target()
      // Move in bounded simulation steps even when the background draws less often.
      for (let remaining = dt; remaining > 0; remaining -= 1 / 60) {
        car += (lane - car) * Math.min(1, Math.min(remaining, 1 / 60) * 12)
      }
      // Keep both the pickup and the car on the same perspective line above the host controls.
      const finish = Math.max(0.145, Math.min(0.313, bottom - 0.455 - (k / h) * 0.1))
      const depth = 0.015 + (finish - 0.017) * f * f
      const pickup = target()
      const carScale = ((k / 450) * finish) / 0.313
      if (!fused) {
        c.clearRect(0, 0, ow, oh)
        c.save()
        c.translate(w / 2 - left, h * 0.455 - top)
        c.save()
        c.translate(k * depth * target() * 0.96, h * depth)
        c.rotate(t * 2)
        c.shadowColor = '#71faff'
        c.shadowBlur = 15
        const r = depth * k * 0.08
        c.fillStyle = '#37fff9'
        c.fillRect(-r, -r, r * 2, r * 2)
        c.fillStyle = '#ecfffc'
        c.fillRect(-r / 2, -r / 2, r, r)
        c.restore()
      }
      if (Math.floor(t / 1.65) > count) {
        if (Math.abs(car - target()) < 0.39) {
          score++
          tone(79)
          flash = 0.19
        }
        count++
      }
      if (fused && race) {
        const a = race.focus,
          b = race.pickup
        a[0] = w * 0.5 + k * finish * 0.96 * car
        a[1] = h * (0.455 + finish)
        a[2] = carScale
        a[3] = (lane - car) * 0.15
        b[0] = w * 0.5 + k * depth * pickup * 0.96
        b[1] = h * (0.455 + depth)
        b[2] = depth * k * 0.08
        b[3] = t * 2
        race.flash = flash > 0 ? 1 : 0
        surface.draw(w, h, t)
      } else {
        c.translate(k * finish * 0.96 * car, h * finish)
        c.scale(carScale, carScale)
        c.rotate((lane - car) * 0.15)
        paintCar(c, flash)
        c.restore()
      }
      return score
    },
    dispose() {
      surface.dispose()
      overlay.remove()
    },
  }
})
