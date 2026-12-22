import { start } from '@mini/game-sdk'

start((canvas, tone) => {
  const c = canvas.getContext('2d')!
  const beat = 0.58
  let time = 0,
    score = 0,
    last = -1,
    pulse = 0,
    feedback = ''
  function tap() {
    const n = Math.round(time / beat)
    if (last === n || n < 1) return
    const diff = time - n * beat
    if (Math.abs(diff) < 0.145) {
      last = n
      score++
      tone([60, 67, 72, 64, 69, 67, 62, 67][n % 8])
      pulse = 1
      feedback = 'PERFECT'
    } else {
      feedback = diff < 0 ? 'EARLY' : 'LATE'
      pulse = 0.5
    }
  }
  return {
    input(phase) {
      if (phase === 'down') tap()
    },
    progress: {
      begin(saved) {
        if (!saved) return
        const { rhythm } = JSON.parse(saved)
        if (Array.isArray(rhythm) && rhythm.length === 3 && rhythm.every(Number.isFinite)) {
          ;[time, score, last] = rhythm
        }
      },
      checkpoint: () => JSON.stringify({ rhythm: [time, score, last] }),
      finished: () => time >= beat * 32.5,
    },
    reset() {
      score = 0
      last = -1
      time = -0.5
      pulse = 0
      feedback = ''
    },
    draw(dt, demo) {
      const w = Math.round(canvas.clientWidth * 1.3),
        h = Math.round(canvas.clientHeight * 1.3)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      time += dt
      pulse = Math.max(0, pulse - dt * 2)
      const pos = time / beat
      if (demo && pos % 1 < 0.1) tap()
      const k = Math.min(w, h) / 440
      c.save()
      c.translate(w / 2, h * 0.456)
      c.scale(k, k)
      const g = c.createRadialGradient(0, 10, 10, 0, 10, 380)
      g.addColorStop(0, '#126a75')
      g.addColorStop(0.56, '#084353')
      g.addColorStop(1, '#091530')
      c.fillStyle = g
      c.fillRect(-w, -h, w * 2, h * 2)
      for (let i = -24; i <= 24; i++) {
        const y = (0.65 + 0.32 * Math.sin(i * 20 + time * 3)) * 95 * (1 + pulse * 0.32)
        c.fillStyle = i % 2 === 0 ? '#2ddcb942' : '#8cfff72a'
        c.fillRect(i * 22, -y, 11, y * 2)
      }
      const circle = (x: number, y: number, r: number, color: string) => {
        c.beginPath()
        c.fillStyle = color
        c.arc(x, y, r, 0, Math.PI * 2)
        c.fill()
      }
      for (let i = 0; i < 54; i++)
        circle(
          Math.sin(i * 81) * 460,
          Math.cos(i * 344) * 270 + Math.sin(time + i) * 8,
          1 + (i % 3),
          '#b6ffce75',
        )
      c.save()
      c.translate(0, -18 - pulse * 9)
      c.rotate(Math.sin(pos * Math.PI) * 0.075)
      circle(0, -20, 94, '#141b39')
      circle(0, -20, 86, '#2cf5cd')
      circle(0, -20, 78, '#0c4050')
      for (const sign of [-1, 1]) {
        c.save()
        c.scale(sign, 1)
        c.beginPath()
        c.moveTo(22, -69)
        c.lineTo(64, -97)
        c.lineTo(70, -23)
        c.fillStyle = '#e1ffec'
        c.fill()
        c.beginPath()
        c.moveTo(40, -61)
        c.lineTo(59, -81)
        c.lineTo(62, -45)
        c.fillStyle = '#ff75a9'
        c.fill()
        c.fillStyle = '#131a39'
        c.beginPath()
        c.roundRect(70, -40, 35, 68, 14)
        c.fill()
        c.fillStyle = '#ff6a96'
        c.beginPath()
        c.roundRect(79, -35, 19, 58, 9)
        c.fill()
        c.restore()
      }
      c.fillStyle = '#ddffeb'
      c.beginPath()
      c.roundRect(-78, -68, 156, 133, 59)
      c.fill()
      c.fillStyle = '#151d3f'
      c.beginPath()
      c.roundRect(-69, -42, 138, 80, 40)
      c.fill()
      for (const sign of [-1, 1]) {
        c.lineWidth = 7
        c.lineCap = 'round'
        c.strokeStyle = '#67ffcc'
        c.beginPath()
        c.arc(sign * 33, -2, 9, Math.PI, 2 * Math.PI)
        c.stroke()
        circle(sign * 45, 12, 5, '#ff8baa')
        c.lineWidth = 3
        c.beginPath()
        c.arc(sign * 5, 4, 5, 0, Math.PI)
        c.stroke()
      }
      c.restore()
      c.fillStyle = '#04192da0'
      c.fillRect(-w, 89, w * 2, 61)
      c.fillStyle = '#71ffcf'
      c.fillRect(-w, 119, w * 2, 2)
      circle(0, 120, 30 + pulse * 11, '#80ffe976')
      circle(0, 120, 29, 'white')
      circle(0, 120, 25, '#142642')
      for (let n = Math.floor(pos); n < pos + 6; n++) {
        if (n < 1 || n <= last) continue
        const x = (n - pos) * 99
        circle(x, 120, 18, '#fdfcde')
        circle(x, 120, 14, n % 2 ? '#ef669f' : '#10d7ad')
      }
      if (pulse > 0) {
        c.globalAlpha = Math.min(1, pulse * 2)
        c.fillStyle = '#fffebe'
        c.font = 'italic 900 20px system-ui'
        c.textAlign = 'center'
        c.fillText(feedback, 0, 81 - (1 - pulse) * 12)
      }
      c.restore()
      return score
    },
  }
})
