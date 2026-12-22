import { say } from '@mini/web-shared'
import { node, button } from './community-ui'
import { api, ApiError } from './player-api'
import './pair-play.css'

type State = {
  code: string
  role: 'host' | 'guest'
  joined: boolean
  accepted: boolean
  closed: boolean
  expires: string
  own: number | null
  other: number | null
  result: 'tie' | 'win' | 'lose' | null
}
const signs = ['✊', '✋', '✌️']
const names = [say('石头', 'Rock'), say('布', 'Paper'), say('剪刀', 'Scissors')]

export function pairPlay(id: string) {
  const dialog = node('dialog', 'pair-panel')
  dialog.setAttribute('aria-label', say('面对面猜拳', 'Pair and play'))
  const head = node('header')
  const close = button('×', () => dialog.close())
  close.setAttribute('aria-label', say('关闭', 'Close'))
  head.append(node('strong', '', say('面对面猜拳', 'Pair and play')), close)
  const stage = node('section')
  const note = node('p', 'pair-note')
  note.setAttribute('role', 'status')
  const toggle = button(
    '',
    async () => {
      const next = await api<{ enabled: boolean }>('/peers/alerts', { enabled: !alerts }, id)
      alerts = next.enabled
      renderAlerts()
    },
    'pair-setting',
  )
  let alerts = false
  function renderAlerts() {
    toggle.textContent = alerts
      ? say('关闭本地提醒队列', 'Disable local alerts')
      : say('启用本地提醒队列', 'Enable local alerts')
    toggle.setAttribute('aria-pressed', String(alerts))
  }
  toggle.disabled = true
  renderAlerts()
  void api<{ enabled: boolean }>('/peers/alerts', undefined, id)
    .then((result) => {
      alerts = result.enabled
      renderAlerts()
      toggle.disabled = false
    })
    .catch(() => {
      toggle.hidden = true
    })
  dialog.append(
    head,
    stage,
    note,
    toggle,
    node(
      'small',
      '',
      say('仅模拟后台投递，不发送系统通知。', 'Local delivery test only. No system notification.'),
    ),
  )
  document.body.append(dialog)
  dialog.showModal()
  let room: State | undefined,
    serial = 0,
    timer = 0,
    expiry = 0
  const request = async (op?: string, extra: Record<string, unknown> = {}) => {
    const token = ++serial
    clearTimeout(timer)
    try {
      const next = await api<State>(
        op ? '/peers' : '/peers/' + room?.code,
        op ? { op, code: room?.code, ...extra } : undefined,
        id,
      )
      if (!dialog.open || serial !== token) return
      note.textContent = ''
      const changed = JSON.stringify(room) !== JSON.stringify(next)
      room = next
      if (changed) render()
    } catch (error) {
      if (!dialog.open || token !== serial) return
      if (error instanceof ApiError && [401, 404].includes(error.status)) home()
      note.textContent = (error as Error).message
    } finally {
      if (dialog.open && serial === token && room && !room.closed && !room.result && !document.hidden)
        timer = window.setTimeout(() => void request(), 1500 + Math.random() * 450)
    }
  }
  const refresh = () => {
    clearTimeout(timer)
    if (dialog.open && room && !room.closed && !room.result && !document.hidden) void request()
  }
  const leave = () => {
    if (room && !room.closed && !room.result)
      void api('/peers', { op: 'leave', code: room.code }, id, true).catch(() => {})
  }
  function home() {
    serial++
    clearTimeout(timer)
    clearTimeout(expiry)
    room = undefined
    note.textContent = ''
    const input = node('input')
    input.inputMode = 'numeric'
    input.type = 'text'
    input.maxLength = 9
    input.autocomplete = 'off'
    input.placeholder = say('输入九位配对码', '9-digit code')
    input.setAttribute('aria-label', input.placeholder)
    const join = button(
      say('加入', 'Join'),
      async () => {
        if (!/^\d{9}$/.test(input.value)) {
          note.textContent = input.placeholder
          input.focus()
          return
        }
        await request('join', { code: input.value })
      },
      'pair-join',
    )
    const row = node('div', 'pair-row')
    row.append(input, join)
    stage.replaceChildren(
      node('div', 'pair-art', '✊  ✋  ✌️'),
      node(
        'p',
        '',
        say('两位玩家在同一站点登录，用配对码碰个面。', 'Sign in on two devices and share a code.'),
      ),
      button(say('生成配对码', 'Create a code'), () => request('create'), 'pair-main'),
      row,
    )
  }
  function render() {
    const r = room!
    const host = r.role === 'host'
    stage.replaceChildren()
    clearTimeout(expiry)
    if (!r.closed && !r.result)
      expiry = window.setTimeout(refresh, Math.max(1000, Date.parse(r.expires) - Date.now() + 100))
    if (r.closed || r.result) {
      const text = !r.result
        ? say('本局已结束', 'Round closed')
        : r.result === 'win'
          ? say('你赢了！', 'You won!')
          : r.result === 'tie'
            ? say('平局', 'A draw')
            : say('对方获胜', 'Opponent won')
      if (r.result) stage.append(node('div', 'pair-art', signs[r.own!] + '  ·  ' + signs[r.other!]))
      stage.append(
        node('h2', 'pair-result', text),
        button(say('再来一局', 'New round'), home, 'pair-main'),
      )
      return
    }
    if (!r.accepted) {
      stage.append(node('strong', 'pair-code', r.code))
      stage.append(
        node(
          'p',
          '',
          host
            ? r.joined
              ? say('有玩家加入，请当面核对配对码。', 'Player joined. Check the code together.')
              : say('请朋友输入此码，三分钟内有效。', 'Share the code. Valid for three minutes.')
            : say('已加入，等待对方确认。', 'Joined. Waiting for confirmation.'),
        ),
      )
      if (host && r.joined)
        stage.append(button(say('确认配对', 'Confirm'), () => request('accept'), 'pair-main'))
    } else if (r.own === null) {
      stage.append(
        node('p', '', say('同时出拳，双方选好后揭晓。', 'Both moves stay hidden until reveal.')),
      )
      const row = node('div', 'pair-moves')
      signs.forEach((s, i) => {
        const move = button(s, () => request('move', { move: i }))
        move.setAttribute('aria-label', names[i])
        row.append(move)
      })
      stage.append(row)
    } else
      stage.append(
        node('div', 'pair-art', signs[r.own]),
        node('p', '', say('等待对方出拳…', 'Waiting for the other move…')),
      )
    stage.append(button(say('离开本局', 'Leave round'), () => request('leave'), 'pair-setting'))
  }
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('online', refresh)
  dialog.onclose = () => {
    serial++
    clearTimeout(timer)
    clearTimeout(expiry)
    leave()
    document.removeEventListener('visibilitychange', refresh)
    window.removeEventListener('online', refresh)
    dialog.remove()
  }
  home()
}
