import type { RenderSurface } from '@mini/game-sdk'

// Cache the skyline only while this renderer is in use.
export function canvas2d(node: HTMLCanvasElement): RenderSurface {
  const c = node.getContext('2d', { alpha: false })!
  const sky = document.createElement('canvas')
  const bg = sky.getContext('2d')!
  let prevH = 0
  function skyLine(w: number, h: number) {
    sky.width = w
    sky.height = Math.ceil(h * 0.455)
    prevH = h
    const floor = h * 0.455,
      k = Math.min(w, h)
    const dusk = bg.createLinearGradient(0, 0, 0, floor)
    dusk.addColorStop(0, '#14063c')
    dusk.addColorStop(0.6, '#c82689')
    dusk.addColorStop(1, '#ff4262')
    bg.fillStyle = dusk
    bg.fillRect(0, 0, w, sky.height)
    bg.fillStyle = '#ffd3ec'
    for (let i = 1; i < 78; i++)
      bg.fillRect(w * ((i * 0.618) % 1), floor * ((i * i * 0.714) % 1), 1.5, 1.5)
    bg.save()
    bg.beginPath()
    bg.arc(w / 2, h * 0.332, h * 0.175, 0, Math.PI * 2)
    bg.clip()
    const sun = bg.createLinearGradient(0, h * 0.16, 0, floor)
    sun.addColorStop(0, '#ffe988')
    sun.addColorStop(1, '#ff206d')
    bg.fillStyle = sun
    bg.fillRect(0, 0, w, h * 0.278)
    for (let i = 0; i < 10; i++) bg.fillRect(0, h * (0.278 + i * 0.019), w, h * (0.015 - i * 0.0009))
    bg.restore()
    for (const side of [-1, 1])
      for (let layer = 0; layer < 2; layer++) {
        for (let i = 0; i < Math.min(64, (w / k) * 11); i++) {
          const x = w / 2 + side * k * (0.1 + layer * 0.09 + i * 0.063)
          const rise =
            h * (0.04 + Math.abs(Math.sin(i * 3.68 + layer + side * 1.42)) * 0.22 * Math.min(1, i / 4))
          bg.fillStyle = layer ? '#130a39' : '#48135f'
          bg.fillRect(x, floor - rise, side * k * 0.062, rise + 1)
          bg.fillStyle = layer ? '#3af6ff' : '#ff539c'
          for (let j = 1; j < (rise / h) * 75; j++)
            if ((j + i) % 4 !== 1)
              bg.fillRect(x + side * k * 0.01, floor - rise + (j * h) / 75, side * k * 0.012, 1.5)
        }
      }
  }
  return {
    draw(w, h, t) {
      if (sky.width !== w || prevH !== h) skyLine(w, h)
      const k = Math.min(w, h)
      c.fillStyle = '#1b1035'
      c.fillRect(0, 0, w, h)
      c.drawImage(sky, 0, 0)
      c.save()
      c.translate(w / 2, h * 0.455)
      function line(x: number, y: number, x2: number, y2: number, color: string, width: number) {
        c.strokeStyle = color
        c.lineWidth = width
        c.beginPath()
        c.moveTo(x, y)
        c.lineTo(x2, y2)
        c.stroke()
      }
      for (let i = 0; i < 34; i++) {
        const d = 0.86 / (i + ((t * 3) % 1) + 1.5)
        line(-w / 2, h * d, w / 2, h * d, '#481c67', 1)
        for (const side of [-1, 1]) {
          const end = 0.86 / (i + ((t * 3) % 1) + 1.99)
          line(
            side * k * 0.48 * d,
            h * d,
            side * k * 0.48 * end,
            h * end,
            '#72caff',
            Math.max(1, d * k * 0.02),
          )
        }
      }
      for (const side of [-1, 1]) {
        line(0, 0, side * k * 1.55, h, '#ff267f', k * 0.012)
        line(0, 0, side * k * 1.43, h, '#38eaff', k * 0.005)
      }
      c.restore()
    },
    dispose() {
      sky.width = sky.height = 1
    },
  }
}
