import { start } from '../../../Common/GameSdk/src/index'
start((canvas, note, report, cloud, device) => {
  const ctx = canvas.getContext('2d')
  let time = 0,
    streak = 0,
    hits = 0,
    since = 0,
    turn = 0,
    reply = '',
    flash = 0,
    limit = 1,
    locked = false
  report('canvas2d', 'initial')
  const words = () =>
    device.display.text?.ui ?? {
      guide: '信标进入光圈时点按',
      hit: '命中',
      miss: '再来一次',
      clear: '信号已接通',
    }
  function strike(demo) {
    if (locked) return
    const hit = Math.abs(Math.cos(time * 2.4)) < 0.25
    streak = hit ? streak + 1 : 0
    if (hit) {
      hits++
      locked = true
    }
    const clear = streak === 3
    reply = clear ? 'clear' : hit ? 'hit' : 'miss'
    flash = 0.6
    note(hit ? 60 + streak * 5 : 43)
    if (hit && !demo) device.vibrate()
    if (!hit || clear) {
      turn++
      if (!demo && cloud.available) {
        void cloud.reportLevel('dawn', clear, Math.max(1, Math.round((time - since) * 1000)), turn)
        if (clear) void cloud.submitScore('lights', hits)
      }
      since = time
      streak = 0
    }
  }
  return {
    reset() {
      time = hits = turn = since = streak = flash = 0
      locked = false
    },
    visibleBottom(ratio) {
      limit = Math.max(0.45, ratio)
    },
    input(phase) {
      if (phase === 'down') strike(false)
    },
    draw(dt, demo) {
      const dpr = Math.min(2, devicePixelRatio)
      const w = innerWidth,
        h = innerHeight,
        size = Math.min(w, h * limit)
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const gradient = ctx.createLinearGradient(0, 0, 0, h)
      gradient.addColorStop(0, '#181435')
      gradient.addColorStop(0.53, '#8b538e')
      gradient.addColorStop(0.83, '#ffab80')
      gradient.addColorStop(1, '#fcdf97')
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, w, h)
      time += dt
      flash = Math.max(0, flash - dt)
      const offset = Math.cos(time * 2.4),
        cx = w * 0.5,
        cy = h * limit * 0.54
      if (Math.abs(offset) > 0.3) locked = false
      if (demo && Math.abs(offset) < 0.08) strike(true)
      function disk(x, y, r, c) {
        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fillStyle = c
        ctx.fill()
      }
      for (let i = 0; i < 54; i++)
        disk(((i * 0.618) % 1) * w, (((i * i * 37) % 61) / 88) * h, 1 + (i % 4) * 0.25, '#fff8d377')
      disk(cx, cy, size * 0.24, '#ffc77e22')
      disk(cx, cy, size * 0.2, '#ffc77e44')
      for (let layer = 0; layer < 3; layer++) {
        for (let i = 0; i < 22; i++) {
          const x = (i * w) / 21,
            top = h * (0.61 + layer * 0.112 + 0.137 * Math.abs(Math.sin(i * 35 + layer)))
          ctx.fillStyle = ['#63356966', '#56345a', '#251c42'][layer]
          ctx.fillRect(x, top, w / 21 + 1, h)
          for (let k = 0; k < 4; k++)
            if ((i + k) % 3)
              ((ctx.fillStyle = '#ffd49366'), ctx.fillRect(x + w / 77, top + k * 10 + 7, w / 120, 4))
        }
      }
      ctx.fillStyle = '#ffefcd99'
      ctx.fillRect(cx - size * 0.35, cy - 1, size * 0.7, 2)
      disk(cx, cy, size * 0.095, '#ffd580')
      disk(cx, cy, size * 0.083, '#b16474')
      const x = cx + offset * size * 0.35
      disk(x, cy, size * 0.052, '#fdf7d944')
      disk(x, cy, size * 0.029, '#fff')
      ctx.fillStyle = '#fff9ed'
      ctx.textAlign = 'center'
      ctx.font = '700 ' + size * 0.075 + 'px system-ui'
      ctx.fillText(String(hits).padStart(2, '0'), cx, cy - size * 0.235)
      ctx.font = '600 ' + size * 0.047 + 'px system-ui'
      ctx.fillText(words()[flash ? reply : 'guide'], cx, cy - size * 0.14)
      for (let i = 0; i < 3; i++)
        disk(
          cx + (i - 1) * size * 0.07,
          cy + size * 0.162,
          size * 0.014,
          i < streak ? '#ffdf71' : '#fff7',
        )
      return hits
    },
  }
})
