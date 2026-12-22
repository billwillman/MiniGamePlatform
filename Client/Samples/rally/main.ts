import { start, connectMultiplayer } from '../../../Common/GameSdk/src/index'
import type {
  RallyFrame,
  RallyStatus,
  RallyOpen,
} from '../../../Common/Contracts/src/api/v1/multiplayer'

const tide = import.meta.env.VITE_RALLY === 'tide'
const capacity = tide ? 4 : 2
const title = tide ? '潮汐竞渡' : '逐日双星'
const accent = tide ? '#74ffe0' : '#ffd872'
const midnight = tide ? '#062833' : '#260f31'
const labels: Record<RallyStatus, string> = {
  connecting: '正在连接…',
  ready: '',
  lobby: '',
  closed: '连接已关闭',
  reconnecting: '正在同步…',
  login: '请登录平台后重试',
  unavailable: '连接失败，请重试',
  invalid: '这个操作暂不可用',
  busy: '正在处理…',
  stale: '房间已变化，请重新加入',
  missing: '房间或版本已失效',
}
type Hit = { x: number; y: number; w: number; h: number; action: () => void }
start((canvas, tone) => {
  const c = canvas.getContext('2d')!
  let frame: RallyFrame | undefined,
    status: RallyStatus = 'lobby'
  let hits: Hit[] = [],
    time = 0,
    offset = 0,
    playing = false,
    visible = 1,
    dirty = true,
    last = -1
  const client = connectMultiplayer({
    onStatus: (s) => {
      status = s
      dirty = true
    },
    onFrame: (state) => {
      frame = state
      offset = state.serverTime - Date.now()
      dirty = true
    },
  })
  function open(request: RallyOpen = { action: 'resume' }) {
    frame = undefined
    status = 'connecting'
    dirty = true
    client.open(request)
  }
  function text(label: string, x: number, y: number, size: number, color = '#fff', weight = 700) {
    c.fillStyle = color
    c.font = weight + ' ' + size + 'px system-ui, sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(label, x, y)
  }
  function panel(x: number, y: number, w: number, h: number, bg: string, r = 12) {
    c.fillStyle = bg
    c.beginPath()
    c.roundRect(x, y, w, h, Math.min(r, h / 2))
    c.fill()
  }
  function button(
    label: string,
    x: number,
    y: number,
    w: number,
    h: number,
    fn: () => void,
    primary = false,
    disabled = false,
  ) {
    panel(x, y, w, h, disabled ? '#ffffff0b' : primary ? accent : '#ffffff24', 15)
    text(
      label,
      x + w / 2,
      y + h / 2,
      Math.min(17, h * 0.36),
      disabled ? '#ffffff55' : primary ? midnight : '#fff',
    )
    if (!disabled) hits.push({ x, y, w, h, action: fn })
  }
  function horizon(w: number, h: number) {
    const sky = c.createLinearGradient(0, 0, 0, h)
    sky.addColorStop(0, tide ? '#081b36' : '#291336')
    sky.addColorStop(0.64, tide ? '#0b9e9b' : '#e25a40')
    sky.addColorStop(1, midnight)
    c.fillStyle = sky
    c.fillRect(0, 0, w, h)
    for (let i = 1; i <= 34; i++) {
      const x = (i * 619.7 + time * 4) % w,
        y = (i * 317.3) % (0.64 * h)
      c.fillStyle = '#fff8'
      c.fillRect(x, y, (i % 3) + 1, 2)
    }
    c.fillStyle = accent
    c.beginPath()
    c.arc(w * 0.5, h * 0.49, Math.min(w * 0.33, h * 0.28), 0, Math.PI * 2)
    c.fill()
    for (let layer = 0; layer < 4; layer++) {
      c.beginPath()
      for (let x = 0; x <= w + 4; x += 4) {
        const phase = (x / w) * 9 + layer * 2 + time * 0.35
        c.lineTo(x, h * (0.52 + layer * 0.072 + Math.sin(phase) * 0.04 + Math.cos(phase * 2.6) * 0.025))
      }
      c.lineTo(w, h)
      c.lineTo(0, h)
      c.closePath()
      c.fillStyle = [midnight + '66', midnight + '99', midnight + 'ca', midnight][layer]
      c.fill()
    }
  }
  function draw(demo: boolean) {
    const dpr = Math.min(devicePixelRatio, 2)
    const w = innerWidth,
      h = innerHeight
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    const scale = Math.min(w / 320, (h * visible) / 288, 1.45)
    const width = w / scale,
      height = (h * visible) / scale
    c.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0)
    hits = []
    horizon(width, h / scale)
    const wide = width > 600 && height < 435
    const box = Math.min(wide ? width * 0.54 : width - 24, 400)
    const center = wide ? width * 0.69 : width / 2,
      x = center - box / 2
    const t = wide ? width * 0.19 : width / 2
    if (!frame || demo) {
      const y = wide ? height * 0.46 : height * 0.24
      text(tide ? '04   /   TIDE RALLY' : '02   /   SUN RALLY', t, y - 34, 13, accent)
      c.save()
      c.shadowColor = midnight
      c.shadowBlur = 10
      text(title, t, y, 32)
      c.restore()
      const cy = wide ? height * 0.49 : height * 0.69
      panel(x, cy - 68, box, 144, midnight + 'ed', 20)
      text(capacity + ' 人  ·  三回合  ·  每人 9 点能量', center, cy - 43, 15, accent)
      text(labels[status] || '同时出招，最高得分，同分比剩余能量', center, cy - 15, 14)
      if (demo) text('轻触开始', center, cy + 34, 18)
      else if (status === 'lobby') {
        button('快速匹配', x + 12, cy + 8, box / 2 - 18, 50, () => open({ action: 'match' }), true)
        button('邀请好友', center + 6, cy + 8, box / 2 - 18, 50, () => open({ action: 'create' }))
      } else {
        button('重新连接', x + 12, cy + 8, box / 2 - 18, 50, () => open(), true, status === 'connecting')
        button('回到大厅', center + 6, cy + 8, box / 2 - 18, 50, () => {
          client.close()
          status = 'lobby'
          dirty = true
        })
      }
      return
    }
    const f = frame
    const ended = f.phase === 'ended',
      waiting = f.phase === 'waiting'
    const seconds = Math.max(0, Math.ceil((f.deadline - Date.now() - offset) / 1000))
    const self = f.players[f.you - 1]
    const live = self && !self.left && !ended
    const y = wide ? height * 0.45 : Math.max(20, height * 0.14 - 10)
    const top = wide ? height / 2 - 108 : height / 2 - 77
    const badge = ended
      ? '对局结束'
      : waiting
        ? '等待组队 · ' + seconds + 's'
        : '回合 ' + f.round + ' / 3 · ' + seconds + 's'
    text(badge, t, y, 18, accent)
    text('房间 ' + f.code, t, y + 24, 13)
    panel(x, top, box, 205, midnight + 'f2', 20)
    for (let i = 0; i < f.capacity; i++) {
      const p = f.players[i]
      const cx = x + ((i + 0.5) * box) / f.capacity
      text(
        p ? (f.you === i + 1 ? '你' : i + 1 + ' 号') : '空位',
        cx,
        top + 20,
        14,
        f.you === i + 1 ? accent : '#fff',
      )
      text(!p ? '…' : p.left ? '退出' : p.score + ' 分', cx, top + 47, 18)
      if (p) text('能量 ' + p.energy, cx, top + 69, 13, accent)
      if (p && !waiting && !p.left)
        text(
          ended ? '' : p.submitted ? '已就绪' : f.last.length ? '上轮 ' + f.last[i] : '思考中',
          cx,
          top + 88,
          12,
          '#ffffffbb',
        )
    }
    const note = ended
      ? f.winners.length
        ? f.winners.map((i) => (i === f.you ? '你' : i + ' 号')).join('、') + ' 获胜'
        : '本局已取消'
      : waiting
        ? f.players.length + ' / ' + capacity + ' 已加入'
        : !f.you
          ? '旁观中'
          : !live
            ? '已退出'
            : self.submitted
              ? '等待揭晓…'
              : '选择本轮能量'
    text(labels[status] || note, center, top + 109, 15)
    if (ended || !live) {
      button(
        '回到大厅',
        x + 16,
        top + 138,
        box - 32,
        48,
        () => {
          client.close()
          status = 'lobby'
          frame = undefined
          dirty = true
        },
        true,
      )
    } else if (waiting) {
      button('邀请加入', x + 8, top + 136, box * 0.36 - 10, 50, () => client.invite(), true)
      button('分享旁观', x + box * 0.36 + 4, top + 136, box * 0.36 - 8, 50, () => client.invite(true))
      button('退出', x + box * 0.72, top + 136, box * 0.28 - 8, 50, () => client.leave())
    } else {
      const size = (box - 14) / 5
      if (!self.submitted)
        for (let n = 1; n <= 5; n++)
          button(
            String(n),
            x + 10 + size * (n - 1),
            top + 136,
            size - 6,
            50,
            () => client.send(n),
            true,
            n > self.energy - (3 - f.round),
          )
      else {
        button('分享旁观', x + 10, top + 136, box / 2 - 15, 50, () => client.invite(true))
        button('退出对局', center + 5, top + 136, box / 2 - 15, 50, () => client.leave())
      }
    }
  }
  return {
    visibleBottom(f) {
      visible = Math.max(0.45, f)
      dirty = true
    },
    run({ mode }) {
      if (mode === 'play' && !playing) open()
      if (mode !== 'play' && playing) {
        client.close()
        frame = undefined
        status = 'lobby'
      }
      playing = mode === 'play'
      dirty = true
    },
    draw(dt, demo) {
      time += dt
      if (dirty || time - last >= 1 / 20) {
        draw(demo)
        dirty = false
        last = time
      }
      return frame?.players[(frame.you || 0) - 1]?.score ?? 0
    },
    input(phase, point) {
      if (phase !== 'down' || !playing || dirty) return
      const scale = Math.min(innerWidth / 320, (innerHeight * visible) / 288, 1.45)
      const x = (point.x * innerWidth) / scale,
        y = (point.y * innerHeight) / scale
      const hit = hits.find((h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h)
      if (hit) {
        hit.action()
        tone(440)
      }
    },
    reset() {
      client.close()
      playing = false
      frame = undefined
      dirty = true
    },
    dispose() {
      client.close()
    },
  }
})
