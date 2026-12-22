import {
  start,
  connectRealtime,
  type RealtimeFrame,
  type RealtimeStatus,
} from '../../../Common/GameSdk/src/index'

const avoid = document.body.dataset.mode === 'drift'
const hints: Record<RealtimeStatus, string> = {
  login: '请先登录，再加入比赛',
  reconnecting: '正在重连…',
  busy: '房间繁忙，请重试',
  unavailable: '连接中断，请重试',
  invalid: '操作无效',
  missing: '房间或版本已失效',
  closed: '已退出',
  connecting: '正在连接…',
  ready: '',
  lobby: '',
}
start((canvas, tone, _renderer, platform, device) => {
  const c = canvas.getContext('2d')!
  let frame: RealtimeFrame | undefined,
    playing = false,
    time = 0,
    visible = 1,
    hint = '',
    pending = false
  let media = '触控模式'
  const client = connectRealtime({
    onStatus(status) {
      pending = status === 'connecting' || status === 'reconnecting'
      hint = hints[status]
      if (hint && !pending) frame = undefined
    },
    onFrame(f) {
      const me = f.players[f.you - 1]
      if (f.phase === 'ended' && frame?.phase !== 'ended' && me && platform.available)
        void platform.submitScore('stars', me.score)
      if (me && frame && me.score > (frame.players[f.you - 1]?.score ?? 0)) tone(740)
      frame = f
    },
  })
  let buttons: { x: number; y: number; w: number; h: number; tap: () => void }[] = []
  const white = '#ebfaff',
    mint = '#63f5cc',
    amber = avoid ? '#ff8088' : '#ffd576'
  function text(label: string, x: number, y: number, size: number, color = white) {
    c.font = '700 ' + size + 'px system-ui, sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillStyle = color
    c.fillText(label, x, y)
  }
  function pill(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color
    c.beginPath()
    c.roundRect(x, y, w, h, Math.min(15, w / 2, h / 2))
    c.fill()
  }
  function button(label: string, x: number, y: number, w: number, tap: () => void, primary = false) {
    const h = Math.max(46, Math.min(54, 44 / geometry().scale))
    pill(x, y, w, h, primary ? mint : '#253250')
    text(label, x + w / 2, y + h / 2, 15, primary ? '#102237' : white)
    buttons.push({ x, y, w, h, tap })
  }
  const bounds = () => ({ w: innerWidth, h: innerHeight * visible })
  function geometry() {
    const { w, h } = bounds()
    const scale = Math.min(w / 344, h / 336, 1.65)
    return { scale, x: (w - 344 * scale) / 2, y: (h - 336 * scale) / 2 }
  }
  async function enable(source: 'microphone' | 'camera') {
    media = '等待确认…'
    const ok = await device.actions(
      source,
      (event) => {
        if (frame?.you) client.move(event.column ?? (avoid ? (frame.target + 1) % 5 : frame.target))
      },
      () => {
        media = '触控模式'
      },
    )
    media = ok ? (source === 'microphone' ? '拍手换轨' : '挥手换轨') : '使用触控'
  }
  const reset = () => {
    frame = undefined
    pending = false
    hint = ''
    client.close()
    device.stopActions()
    media = '触控模式'
  }
  return {
    visibleBottom(value) {
      visible = value
    },
    reset,
    run({ mode }) {
      if (mode === 'play' && !playing) {
        pending = true
        client.open()
      }
      if (mode !== 'play') reset()
      playing = mode === 'play'
    },
    draw(dt, demo) {
      time += dt
      const ratio = Math.min(devicePixelRatio, 2)
      const { x, y, scale } = geometry()
      if (
        canvas.width !== Math.round(innerWidth * ratio) ||
        canvas.height !== Math.round(innerHeight * ratio)
      ) {
        canvas.width = Math.round(innerWidth * ratio)
        canvas.height = Math.round(innerHeight * ratio)
      }
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
      const bg = c.createLinearGradient(0, 0, innerWidth, innerHeight)
      bg.addColorStop(0, '#10152f')
      bg.addColorStop(0.6, '#172348')
      bg.addColorStop(1, '#123c48')
      c.fillStyle = bg
      c.fillRect(0, 0, innerWidth, innerHeight)
      for (let i = 0; i < 65; i++) {
        c.fillStyle = i % 7 === 0 ? mint : '#ffffff55'
        c.fillRect((i * 89.3) % innerWidth, (i * i * 61.1 + time * 4) % innerHeight, 2, 2)
      }
      c.translate(x, y)
      c.scale(scale, scale)
      buttons = []
      const f = frame,
        me = f?.players[f.you - 1]
      const live = f?.phase === 'playing'
      text(
        live
          ? '剩余 ' + f.timeLeft + ' 秒     ·     ' + (me ? '我 ' + me.score + ' 分' : '旁观中')
          : avoid
            ? '流星闪避'
            : '星光接力',
        172,
        26,
        live ? 20 : 29,
        mint,
      )
      const sub =
        f?.phase === 'waiting'
          ? '已加入 ' + f.players.length + ' / ' + f.seats + ' 人 · 两人即可开始'
          : live
            ? '领先 ' +
              Math.max(...f.players.map((p) => p.score)) +
              ' 分  ·  ' +
              f.players.length +
              ' 人  ·  ' +
              media
            : f?.phase === 'ended'
              ? (f.winners.includes(f.you) ? (avoid ? '闪避冠军' : '摘星冠军') : '比赛结束') +
                ' · ' +
                (me?.score ?? 0) +
                ' 分'
              : hint ||
                (media === '触控模式'
                  ? avoid
                    ? '避开亮起的红色轨道'
                    : '星星落下前，点亮它所在的轨道'
                  : media)
      text(sub, 172, 59, 15)
      const target = live ? f.target : Math.floor(time) % 5
      const progress = live ? (f.tick % f.hz) / f.hz : time % 1
      for (let i = 0; i < 5; i++) {
        const cx = 44 + i * 64
        pill(cx - 28, 80, 56, 122, i === target ? (avoid ? '#ff334955' : '#ffd57630') : '#05092388')
        if (i === target) text('✦', cx, 100 + progress * 68, 37, amber)
        if (live) {
          const people = f.players.filter((p) => p.lane === i && p.online)
          text(String(people.length), cx, 184, 15, white)
          people
            .slice(0, 8)
            .forEach((p, n) => pill(cx - 23 + n * 6, 166, 4, 6, p.seat === f.you ? mint : '#9ca4d6'))
        }
        if ((live ? me?.lane : target) === i) pill(cx - 23, 195, 46, 6, mint)
      }
      if (demo) {
        text(avoid ? '2 – 8 人  ·  避开红色轨道' : '2 – 32 人  ·  20 秒争夺战', 172, 247, 19)
        text('触控、挥手或拍手换轨', 172, 280, 15, mint)
      } else if (pending) {
        text(hint || '正在连接…', 172, 256, 18)
      } else if (!f || f.phase === 'ended') {
        button(
          '快速匹配',
          16,
          219,
          151,
          () => {
            pending = true
            client.open({ action: 'match' })
          },
          true,
        )
        button('好友房', 177, 219, 151, () => {
          pending = true
          client.open({ action: 'create' })
        })
        button('拍手输入', 16, 276, 151, () => void enable('microphone'))
        button('挥手输入', 177, 276, 151, () => void enable('camera'))
      } else if (f.phase === 'waiting') {
        button('邀请好友', 16, 219, 151, () => client.invite(), true)
        button('分享旁观', 177, 219, 151, () => client.invite(true))
        if (f.you === 1 && f.players.length >= 2)
          button('开始比赛', 16, 276, 151, () => client.start(), true)
        else text('等待开赛', 90, 299, 16)
        button('退出房间', 177, 276, 151, () => {
          client.leave()
          reset()
        })
      } else {
        text(me ? (avoid ? '移到安全轨道' : '左右滑动或点按星轨') : '只读旁观', 172, 244, 18, mint)
        button('分享旁观', 16, 276, 151, () => client.invite(true))
        button('退出房间', 177, 276, 151, () => {
          client.leave()
          reset()
        })
      }
      return me?.score ?? 0
    },
    input(phase, p) {
      if (!playing || phase === 'up') return
      const g = geometry()
      const x = (p.x * innerWidth - g.x) / g.scale,
        y = (p.y * innerHeight - g.y) / g.scale
      if (y >= 78 && y <= 209 && x >= 12 && x <= 332) client.move(Math.min(4, Math.floor((x - 12) / 64)))
      if (phase === 'down')
        buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.tap()
    },
    dispose: reset,
  }
})
