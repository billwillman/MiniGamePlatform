import { start } from '@mini/game-sdk'

// Small fixed-height pixel canvas. The sky and coast are painted once per resize.
const tau = Math.PI * 2
function rng(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
function paintSky(bg: HTMLCanvasElement) {
  const w = bg.width,
    h = bg.height,
    horizon = Math.round(h * 0.68),
    sun = Math.round(w * 0.695),
    cy = Math.round(h * 0.438)
  const c = bg.getContext('2d')!
  const rect = (x: number, y: number, width: number, height: number, color: string) => {
    c.fillStyle = color
    c.fillRect(Math.round(x), Math.round(y), Math.ceil(width), Math.ceil(height))
  }
  const random = rng(64)
  const sky = c.createLinearGradient(0, 0, 0, horizon)
  ;['#514486', '#9b649e', '#e6808e', '#ff996d', '#ffbc6e', '#ffe8a0'].forEach((s, i) =>
    sky.addColorStop(i / 5, s),
  )
  c.fillStyle = sky
  c.fillRect(0, 0, w, horizon)
  const glow = c.createRadialGradient(sun, cy, 8, sun, cy, 119)
  glow.addColorStop(0, '#ffff9b')
  glow.addColorStop(0.42, '#ffb44288')
  glow.addColorStop(1, '#ffa74800')
  c.fillStyle = glow
  c.fillRect(0, 0, w, horizon)
  for (let i = 0; i < w / 6; i++) rect(random() * w, random() * h * 0.3, 1, 1, '#fffad99a')
  for (let i = -35; i <= 35; i++) {
    const span = Math.round(Math.sqrt(35 * 35 - i * i))
    rect(sun - span, cy + i, span * 2 + 1, 1, i < 8 ? '#fffcc9' : '#ffe995')
  }
  for (let i = 0; i < 40; i++) {
    const y = random() * horizon
    rect(random() * w, y, 4 + random() * 85, 1 + random() * 1.1, y < cy ? '#ffad9880' : '#ffb06790')
  }
  function cloud(x: number, y: number, k: number, dark: boolean) {
    const cols = dark
      ? ['#ffb389', '#e78188', '#a05d8c', '#764e84']
      : ['#ffdc92', '#ffac77', '#f28779', '#e17980']
    const lumps = Array.from({ length: 17 }, () => ({
      x: random() * 118,
      y: random() * 13,
      r: 5 + random() * 16,
    }))
    for (let pass = 0; pass < 4; pass++) {
      for (const p of lumps) {
        const r = p.r * k,
          base = y - p.y * k + pass * 3 * k
        for (let j = 0; j <= r; j += 2) {
          const dx = Math.round(Math.sqrt(r * r - j * j) / 2) * 2
          if (base - j < y + 2) rect(x + p.x * k - dx, base - j, dx * 2, y - base + j + 2, cols[pass])
        }
      }
      rect(x - 6 * k, y + pass * 1.5, 147 * k, 2, cols[pass])
    }
    for (let i = 0; i < 14; i++)
      rect(
        x + (random() * 155 - 12) * k,
        y + (random() * 14 + 2) * k,
        random() * 40 * k,
        1 + random() * 2,
        cols[2],
      )
  }
  cloud(-39, h * 0.33, 1.18, true)
  cloud(w * 0.38, h * 0.196, 0.55, true)
  cloud(w - 79, h * 0.305, 0.99, true)
  cloud(w * 0.38, h * 0.49, 0.64, false)
  cloud(w - 48, h * 0.54, 0.73, false)
  cloud(-23, h * 0.568, 0.81, false)
  for (let i = 0; i < 32; i++) rect(random() * w, cy + random() * 40 - 11, random() * 49, 1, '#ffdb9780')
  // Alternating ridges frame an opening in the mountains, directly under the sun.
  for (let layer = 0; layer < 3; layer++) {
    let jitter = 0
    for (let x = 0; x < w; x++) {
      jitter = jitter * 0.89 + (random() - 0.5) * 2
      const val = Math.min((Math.abs(x - sun) / w) * 3.4, 1)
      const ht =
        (Math.abs(Math.sin(x * 0.034 + layer * 2)) * 0.45 + 0.32 + Math.sin(x * 0.1 + layer) * 0.12) *
          [35, 31, 24][layer] *
          val +
        jitter +
        (2 - layer) * 4
      rect(x, horizon - ht, 1, ht + 1, ['#e27a73', '#ba627b', '#765381'][layer])
    }
  }
  const water = c.createLinearGradient(0, horizon, 0, h)
  water.addColorStop(0, '#fd9980')
  water.addColorStop(0.23, '#b16c97')
  water.addColorStop(0.6, '#5f5591')
  water.addColorStop(1, '#24386a')
  c.fillStyle = water
  c.fillRect(0, horizon, w, h - horizon)
  for (let i = 0; i < w * 2; i++) {
    const dy = random() * (h - horizon)
    rect(
      random() * w,
      horizon + dy,
      (2 + random() * 12) * (1 + dy / 100),
      1 + Math.floor((random() * dy) / 50),
      random() > 0.5 ? '#ffac8960' : '#322d743d',
    )
  }
  function pine(x: number, y: number, h: number, color: string) {
    rect(x - 1, y - h, 2, h, color)
    for (let j = 0; j < 4; j++) {
      const size = h * (0.15 + j * 0.031)
      for (let k = 0; k < size; k++)
        rect(x - k * 0.82, y - h + j * h * 0.177 + k * 1.45, 1 + k * 1.64, 2, color)
    }
  }
  function coast(x0: number, len: number, level: number, amp: number, color: string) {
    let jitter = 0
    for (let j = 0; j < len; j++) {
      jitter = jitter * 0.87 + random() * 3 - 1.5
      const height = Math.max(1, Math.sin((Math.PI * j) / len) ** 0.73 * amp + jitter)
      const x = x0 + j
      rect(x, level - height, 1, height + 1, color)
      if (random() < 0.27) pine(x, level - height + 2, random() * amp * 0.8 + 5, color)
      if (random() < 0.25) rect(x, level + 1 + random() * height * 0.7, random() * 13, 1, color + '80')
    }
  }
  const island = Math.round(w * 0.92)
  coast(-45, w * 0.38 + 45, horizon + 9, 21, '#624876')
  coast(island - 51, 145, horizon + 12, 19, '#503e6d')
  const top = horizon - 36
  for (let j = 0; j < 43; j++) {
    let r = 4 + Math.floor(j / 12)
    rect(island - r, top + j, 2 * r, 1, j % 18 < 9 ? '#fff2b0' : '#e9514c')
    rect(island + r - 3, top + j, 4, 1, '#673a6399')
  }
  rect(island - 7, top - 2, 14, 3, '#452e58')
  rect(island - 5, top - 8, 10, 6, '#fff9ad')
  for (const dx of [-5, 0, 4]) rect(island + dx, top - 8, 1, 6, '#512946')
  for (let j = 0; j <= 6; j++) rect(island - j, top - 14 + j, j * 2 + 1, 1, '#513354')
  rect(island, top - 18, 1, 4, '#513354')
  rect(island - 1, top + 5, 2, 4, '#603f63')
  coast(island - 28, 80, horizon + 15, 11, '#312b54')
  coast(-72, w * 0.32 + 60, h - 13, 38, '#302b54')
  coast(-68, w * 0.245 + 56, h + 18, 62, '#161d40')
  coast(w - 56, 130, h + 11, 32, '#211e43')
  pine(8, h - 10, 92, '#1b1e42')
  pine(w - 12, h - 8, 56, '#201f43')
}
function plane(c: CanvasRenderingContext2D, t: number) {
  const r = (x: number, y: number, w: number, h: number, col: string) => {
    c.fillStyle = col
    c.fillRect(x, y, w, h)
  }
  // Compact sprite, drawn from back to front in local pixel coordinates.
  const ink = '#402548',
    red = '#ef4037',
    light = '#ff8e52',
    cream = '#fff4c7'
  r(-30, -11, 7, 15, ink)
  r(-32, -10, 8, 10, ink)
  r(-30, -9, 5, 11, red)
  r(-30, -6, 5, 3, cream)
  r(-20, 5, 36, 4, ink)
  r(-18, 8, 30, 3, ink)
  r(-12, 10, 19, 2, ink)
  for (const dx of [-7, 12]) {
    r(dx, 8, 2, 7, ink)
    r(dx - 3, 13, 8, 5, ink)
    r(dx - 2, 12, 6, 7, ink)
    r(dx, 14, 3, 3, '#aaa0bc')
  }
  r(-6, -13, 2, 13, ink)
  r(17, -15, 2, 18, ink)
  r(-2, -11, 9, 10, ink)
  r(0, -10, 6, 6, '#ecac65')
  r(3, -9, 6, 3, '#352647')
  r(4, -9, 3, 2, '#bde9fc')
  r(-8, -6, 8, 2, '#ff3857')
  r(-13, -8, 6, 3, '#ff3857')
  r(9, -10, 4, 8, ink)
  r(10, -9, 2, 6, '#80daf7')
  r(-29, -2, 53, 8, ink)
  r(-22, 5, 45, 3, ink)
  r(-12, -4, 36, 13, ink)
  r(-27, 0, 48, 4, red)
  r(-20, 4, 40, 2, red)
  r(-10, -2, 30, 9, red)
  r(-10, -2, 31, 2, light)
  r(-26, 1, 38, 2, cream)
  r(-10, 6, 32, 2, '#a22744')
  r(14, -3, 5, 11, cream)
  r(19, -4, 3, 13, '#623950')
  r(21, -1, 6, 6, ink)
  r(22, 0, 4, 4, light)
  r(-34, -1, 12, 4, ink)
  r(-33, 0, 11, 1, light)
  r(-6, -19, 26, 6, ink)
  r(-9, -18, 33, 4, ink)
  r(-6, -18, 26, 3, light)
  r(-7, -17, 27, 2, red)
  r(-14, 1, 24, 5, ink)
  r(-17, 2, 26, 3, red)
  r(-15, 2, 25, 1, light)
  r(-11, 3, 2, 2, cream)
  r(25, -11, 2, 26, '#ffe4bd75')
  const size = Math.round(Math.abs(Math.cos(t * 38)) * 12)
  r(26, -size + 2, 2, size * 2 + 1, '#fffdd7')
  r(25, 1, 4, 3, ink)
}
start((canvas, tone, _renderer, platform) => {
  canvas.style.imageRendering = 'pixelated'
  const c = canvas.getContext('2d', { alpha: false })!
  const sky = document.createElement('canvas')
  let w = 0,
    h = 0,
    t = 0,
    aim = 0.46,
    v = 0,
    pressed = false,
    padPressed = false,
    score = 0,
    flash = 0
  const gap = 0.59,
    px = 0.265
  let offset = 0.58,
    count = 0
  let elapsed = 0,
    targets = 0,
    collected = 0
  const ringY = (n: number) => 0.435 + 0.176 * Math.sin(n * 2.24 + 0.25)
  return {
    gamepad(state) {
      padPressed = state.connected && (state.buttons[0] > 0.5 || state.axes[1] < -0.4)
    },
    progress: {
      begin(saved) {
        elapsed = targets = collected = 0
        score = flash = 0
        pressed = false
        if (!saved) return
        const { flight } = JSON.parse(saved)
        if (Array.isArray(flight) && flight.length === 6 && flight.every(Number.isFinite)) {
          ;[t, aim, v, offset, count, score] = flight
        }
      },
      checkpoint: () => JSON.stringify({ flight: [t, aim, v, offset, count, score] }),
    },
    input(phase) {
      if (phase === 'down') pressed = true
      if (phase === 'up') pressed = false
    },
    reset() {
      v = 0
      aim = 0.46
      offset = 0.58
      count = score = 0
      pressed = false
    },
    draw(dt, demo) {
      const width = Math.round((320 * canvas.clientWidth) / Math.max(1, canvas.clientHeight))
      if (width !== w) {
        w = canvas.width = sky.width = Math.max(1, width)
        h = canvas.height = sky.height = 320
        paintSky(sky)
      }
      t += dt
      offset -= dt * 0.255
      if (offset < px - gap * 0.58) {
        offset += gap
        count++
      }
      if (demo) {
        const a = (px + gap - offset) / gap
        const smooth = (1 - Math.cos(a * Math.PI)) * 0.5
        aim = ringY(count - 1) * (1 - smooth) + ringY(count) * smooth + 0.018 * Math.sin(t * 3)
        v = 0
      } else {
        elapsed += dt
        v = Math.max(-0.58, Math.min(0.58, v + dt * (pressed || padPressed ? -1.49 : 0.95)))
        aim += v * dt
        if (aim > 0.84 || aim < 0.18) {
          aim = Math.max(0.18, Math.min(aim, 0.84))
          v = 0
        }
      }
      c.drawImage(sky, 0, 0)
      const random = rng(41)
      for (let i = 0; i < 112; i++) {
        const y = random() * 94
        const x = w * 0.695 + (random() - 0.5) * (32 + y * 0.95) + Math.sin(i + t) * 5
        c.fillStyle = i % 3 ? '#ffbd7088' : '#ffef9edd'
        c.fillRect(
          Math.round(x),
          218 + Math.round(y),
          Math.floor(2 + random() * (9 + y * 0.12)),
          1 + (i % 2),
        )
      }
      for (let i = 0; i < 6; i++) {
        const x = Math.round(((t * 5 + i * 13) % (w * 0.58)) + w * 0.39)
        const y = Math.round(84 + Math.sin(3 * i) * 15 + i * 2)
        c.fillStyle = '#713958'
        const dy = Math.round(2 * Math.sin(i + t * 4))
        for (let j = 0; j < 5; j++)
          c.fillRect(x + j - 2, y + Math.round((Math.abs(j - 2) * dy) / 2), 1, 1)
      }
      const scale = Math.min(1, w / 295)
      const size = 18 * scale
      for (let j = 0; j < 2; j++) {
        const x = (offset + gap * j) * w,
          y = ringY(count + j) * h
        const dist = x - px * w
        const crossing = j === 0 && dist <= 0 && dist + dt * 0.255 * w > 0
        const hit = crossing && Math.abs(y - aim * h) < size + 6
        if (!demo && crossing && platform.available) {
          targets++
          const ms = Math.max(1, Math.round(elapsed * 1000))
          if (hit) {
            collected++
            void platform.submitScore('rings', collected)
            if (collected === 1) void platform.submitScore('first-ring', ms)
          }
          if (targets === 3) {
            void platform.reportLevel('coast', collected > 0, ms)
            if (!collected) void platform.submitScore('rings', 0)
          }
        }
        if (hit) {
          score++
          flash = 0.42
          tone(73 + (score % 3) * 3)
        }
        if (dist < 0 && flash > 0) {
          for (let k = 0; k < 12; k++) {
            const a = (k * tau) / 12,
              d = (0.42 - flash) * 88
            c.fillStyle = '#fffdd3'
            c.fillRect(x + d * Math.cos(a), y + d * Math.sin(a), 2, 2)
          }
          continue
        }
        if (dist < 0 && dist < -0.08 * w) continue
        c.save()
        c.translate(x, y)
        for (const [r, col] of [
          [21, '#f59621'],
          [19, '#fff4a1'],
          [17, '#ffb326'],
          [15, '#ac532b'],
        ] as const) {
          c.beginPath()
          c.strokeStyle = col
          c.lineWidth = 2.55 * scale
          c.ellipse(0, 0, r * scale * 0.72, r * scale, 0, 0, tau)
          c.stroke()
        }
        c.fillStyle = '#fffedb'
        c.fillRect(-12 * scale, -17 * scale, 8 * scale, 2)
        c.fillRect(-9 * scale, -20 * scale, 2, 8 * scale)
        c.restore()
      }
      flash -= dt
      const y = aim * h
      for (let i = 0; i < 19; i++) {
        const f = (i / 19 + t * 0.9) % 1
        c.fillStyle = '#fffad9' + (f < 0.6 ? 'ae' : '6a')
        c.fillRect(
          Math.floor(px * w - 26 * scale - f * 100),
          Math.floor(y + Math.sin(i) * f * 7 + v * f * 43),
          2 + Math.ceil(f * 4),
          2,
        )
      }
      c.save()
      c.translate(Math.round(px * w), Math.round(y))
      c.scale(scale * 1.24, scale * 1.24)
      c.rotate(demo ? Math.sin(t * 2) * 0.09 : v * 0.53)
      plane(c, t)
      c.restore()
      return score
    },
  }
})
