import { copyText, requestId as newRequestId, say } from '@mini/web-shared'
import {
  orbitRules,
  type RoomLobby,
  type RoomStart,
  type RoomState,
  type RoomCommand,
} from '@mini/contracts'
import { api, ApiError } from './player-api'
import { button, node, notify } from './community-ui'
import { followRoom } from './room-sync'
import './rooms.css'

function artwork() {
  const hero = node('div', 'orbit-art')
  hero.setAttribute('aria-hidden', 'true')
  for (const value of '0001001202111221') hero.append(node('span', 'satellite side-' + value))
  return hero
}
const title = () => say('星轨四连', 'Orbit Four')
const rules = () =>
  say(
    '轮流选一列落子，横、竖或斜线连成四颗获胜。每回合 45 秒，离开页面继续计时。',
    'Choose a column to drop a disc. Connect four in any direction. Each turn lasts 45s, even while away.',
  )

export function openRooms(section: HTMLElement, actor: string, login: () => void) {
  section.classList.add('orbit')
  const shell = section.closest('dialog')!
  const panel = node('div', 'orbit-panel')
  section.append(panel)
  let sync: ReturnType<typeof followRoom> | undefined,
    tick = 0,
    session = 0,
    busy = false
  const reset = () => {
    session++
    sync?.stop()
    sync = undefined
    window.clearInterval(tick)
    section.classList.remove('orbit-in-game')
    panel.removeAttribute('data-revision')
    panel.replaceChildren()
    section.parentElement?.scrollTo(0, 0)
  }
  const observer = new MutationObserver(() => {
    if (!section.isConnected) dispose()
  })
  function dispose() {
    observer.disconnect()
    shell.removeEventListener('close', dispose)
    reset()
  }
  observer.observe(section.parentElement!, { childList: true })
  shell.addEventListener('close', dispose)
  function message(e: unknown) {
    reset()
    const expired = e instanceof ApiError && e.status === 401
    panel.append(
      node('p', 'cp-state', (e as Error).message),
      button(
        expired ? say('重新登录', 'Sign in') : say('返回大厅', 'Back to lobby'),
        expired ? login : lobby,
        'social-primary',
      ),
    )
  }
  async function lobby() {
    reset()
    const id = session
    const hero = node('div', 'orbit-hero'),
      text = node('div')
    text.append(
      node('span', 'orbit-kicker', 'ORBIT  /  01'),
      node('h3', '', title()),
      node('span', 'orbit-meta', say('双人 · 实时对战 · 仅在线', '1v1 · Live · Online only')),
    )
    hero.append(text, artwork())
    panel.append(hero, node('p', 'orbit-rules', rules()))
    if (!actor) {
      panel.append(button(say('登录后联机', 'Sign in to play'), login, 'social-primary'))
      return
    }
    const loading = node('p', 'cp-state', say('正在同步…', 'Syncing…'))
    panel.append(loading)
    let result: RoomLobby
    try {
      result = await api<RoomLobby>('/rooms', undefined, actor)
    } catch (e) {
      if (id === session) message(e)
      return
    }
    if (id !== session) return
    loading.remove()
    if (result.active) {
      await enter(result.active)
      return
    }
    const choices = node('div', 'orbit-actions'),
      join = node('form', 'orbit-join'),
      input = node('input', 'orbit-input')
    const quick = button(say('快速匹配', 'Quick match'), () => start('quick'), 'social-primary')
    quick.id = 'quick-match'
    const friend = button(say('创建好友房', 'Create room'), () => start('friend'), 'social-secondary')
    friend.id = 'create-room'
    choices.append(quick, friend)
    input.type = 'text'
    input.maxLength = 10
    input.autocomplete = 'off'
    input.autocapitalize = 'characters'
    input.spellcheck = false
    input.placeholder = say('输入 8 位房间码', '8-character room code')
    input.setAttribute('aria-label', input.placeholder)
    input.id = 'room-code'
    const hint = node('div', 'orbit-hint')
    hint.setAttribute('role', 'status')
    join.onsubmit = (e) => {
      e.preventDefault()
      void start('join')
    }
    const joinActions = node('div', 'orbit-actions')
    const play = button(say('加入对战', 'Join room'), () => start('join'), 'social-secondary')
    play.id = 'join-room'
    const view = button(say('观战', 'Watch'), () => start('watch'), 'social-secondary')
    view.id = 'watch-room'
    joinActions.append(play, view)
    join.append(input, joinActions, hint)
    const stats = node('div', 'orbit-stats')
    for (const [label, value] of [
      [say('已对战', 'Played'), result.played],
      [say('胜场', 'Wins'), result.wins],
      [say('平局', 'Draws'), result.draws],
    ] as const) {
      const stat = node('div')
      stat.append(node('b', '', String(value)), node('span', '', label))
      stats.append(stat)
    }
    panel.append(choices, join, stats)
    if (result.recent)
      panel.append(button(say('查看上一局', 'Last result'), () => enter(result.recent!), 'social-link'))
    let pending: RoomStart | undefined
    async function start(mode: RoomStart['mode'] | 'watch') {
      if (busy || id !== session) return
      const code = input.value.trim().toUpperCase().replace(/[\s-]/g, '')
      if ((mode === 'watch' || mode === 'join') && !/^[2-9A-HJ-NP-Z]{8}$/.test(code)) {
        hint.textContent = say('请检查 8 位房间码', 'Check the room code')
        input.focus()
        return
      }
      busy = true
      const buttons = panel.querySelectorAll('button')
      for (const b of buttons) b.disabled = true
      hint.textContent = say('正在连接…', 'Connecting…')
      try {
        if (mode === 'watch') return await enter(code)
        if (!pending || pending.mode !== mode || (pending.mode === 'join' && pending.code !== code)) {
          const params = { nonce: newRequestId(), game: orbitRules.id }
          pending = mode === 'join' ? { ...params, mode, code } : { ...params, mode }
        }
        const state = await api<RoomState>('/rooms', pending, actor)
        if (session === id) show(state)
      } catch (e) {
        if (session !== id) return
        if (e instanceof ApiError && e.status === 409) {
          await lobby()
          return
        }
        if (e instanceof ApiError && e.status === 401) {
          message(e)
          return
        }
        hint.textContent = (e as Error).message
      } finally {
        busy = false
        for (const b of buttons) b.disabled = false
      }
    }
  }
  async function enter(code: string) {
    const id = session
    try {
      const state = await api<RoomState>('/rooms/' + code, undefined, actor)
      if (id === session) show(state)
    } catch (e) {
      if (id === session) message(e)
    }
  }
  function show(state: RoomState) {
    reset()
    const id = session
    section.classList.add('orbit-in-game')
    sync = followRoom(
      state,
      actor,
      paint,
      (ok) => {
        if (id !== session) return
        const net = panel.querySelector<HTMLElement>('.orbit-net')
        if (net) net.textContent = ok ? '' : say('连接中断，正在重连…', 'Reconnecting…')
        panel.classList.toggle('orbit-offline', !ok)
      },
      (e) => {
        if (id === session) message(e)
      },
    )
  }
  async function send(command: RoomCommand) {
    if (busy || !sync) return
    busy = true
    panel.classList.add('orbit-sending')
    try {
      await sync.send(command)
    } finally {
      busy = false
      panel.classList.remove('orbit-sending')
    }
  }
  function paint(room: RoomState, remaining: () => number) {
    window.clearInterval(tick)
    const { phase, revision, turn, you, code, winner, reason } = room
    panel.dataset.revision = String(revision)
    const info = node('div', 'orbit-info')
    const top = node('div', 'orbit-topic')
    top.append(node('strong', '', title()))
    const roomCode = node('code', '', code)
    const copy = button(
      '',
      async () => {
        notify(
          (await copyText(roomCode))
            ? say('房间码已复制', 'Code copied')
            : say('请手动复制房间码 ', 'Copy the code manually ') + code,
        )
      },
      'orbit-code',
    )
    copy.title = say('复制房间码', 'Copy room code')
    copy.append(node('span', '', say('房间', 'Room')), roomCode)
    top.append(copy)
    const sides = node('div', 'orbit-players')
    for (const player of [1, 2]) {
      const name = room.names[player - 1] ?? say('等待加入', 'Waiting…')
      const row = node('div', 'orbit-player' + (turn === player && phase === 'playing' ? ' active' : ''))
      row.append(node('span', 'satellite side-' + player), node('strong', '', name))
      if (you === player) row.append(node('span', 'orbit-me', say('我', 'You')))
      sides.append(row)
    }
    const status = node('div', 'orbit-status'),
      counter = node('span', 'orbit-seconds')
    const turnText =
      turn === you ? say('轮到你落子', 'Your turn') : say('等待对手落子', 'Opponent’s turn')
    let label = you
      ? turnText
      : say('观战中 · ', 'Watching · ') +
        (turn === 1 ? say('绿方落子', 'Green to play') : say('蓝方落子', 'Blue to play'))
    let tip = rules()
    if (phase === 'waiting') {
      label =
        room.mode === 'quick'
          ? say('正在匹配对手', 'Finding a player')
          : say('等待好友加入', 'Waiting for a friend')
      tip =
        room.mode === 'quick'
          ? say(
              '找到对手后自动开始，先连成四颗获胜。',
              'The match starts automatically. Connect four to win.',
            )
          : say(
              '点房间码复制，发给好友。对方可在联机大厅输入房间码加入或观战。',
              'Tap the code to copy it. A friend can enter it in the lobby to play or watch.',
            )
    }
    if (phase === 'ended') {
      label = winner
        ? you
          ? winner === you
            ? say('你赢了！', 'Victory!')
            : say('对手获胜', 'Defeat')
          : winner === 1
            ? say('绿方获胜', 'Green wins')
            : say('蓝方获胜', 'Blue wins')
        : reason === 'draw'
          ? say('平局', 'Draw')
          : say('房间已关闭', 'Room closed')
      tip =
        reason === 'four'
          ? say('四颗连成一线', 'Four in a row')
          : reason === 'draw'
            ? say('棋盘已满', 'Board full')
            : reason === 'timeout'
              ? say('回合超时', 'Turn timed out')
              : reason === 'resign'
                ? say('一方认输', 'A player resigned')
                : reason === 'expired'
                  ? say('等待超时，未计入战绩', 'Wait expired. No result recorded.')
                  : say('匹配已取消', 'Cancelled')
    }
    status.setAttribute('role', 'status')
    status.append(node('strong', '', label), counter)
    const net = node('div', 'orbit-net')
    net.setAttribute('role', 'status')
    const controls = node('div', 'orbit-controls')
    if (phase === 'ended' || !you) {
      controls.append(
        button(
          phase === 'ended' ? say('返回大厅', 'Back to lobby') : say('退出观战', 'Stop watching'),
          lobby,
          'social-primary',
        ),
      )
    } else {
      const quit = button(
        phase === 'waiting' ? say('取消等待', 'Cancel waiting') : say('认输', 'Resign'),
        async () => {
          if (phase === 'waiting') return send({ kind: 'leave', revision })
          const yes = button(
            say('确认认输', 'Confirm'),
            () => send({ kind: 'leave', revision }),
            'social-secondary orbit-danger',
          )
          const no = button(
            say('继续对战', 'Keep playing'),
            () => controls.replaceChildren(quit),
            'social-secondary',
          )
          controls.replaceChildren(no, yes)
        },
        'social-secondary',
      )
      controls.append(quit)
    }
    info.append(top, sides, status, net)
    const content = node('div', 'orbit-game')
    const playable = phase === 'playing' && turn === you
    const board = node('div', 'orbit-board')
    board.setAttribute('aria-label', say('四连棋盘', 'Orbit Four board'))
    const { width, height } = orbitRules
    for (let i = 0; i < width; i++) {
      const col = button('', () => send({ kind: 'drop', column: i, revision }), 'orbit-column')
      col.dataset.col = String(i)
      col.disabled = !playable || room.cells[i] !== '0'
      const values = []
      for (let j = 0; j < height; j++) {
        const index = j * width + i
        const color = room.cells[index]
        values.push(
          color === '1' ? say('绿', 'green') : color === '2' ? say('蓝', 'blue') : say('空', 'empty'),
        )
        const token = node('span', 'satellite side-' + color)
        if (room.last === index) token.classList.add('orbit-last')
        if (room.line.includes(index)) token.classList.add('orbit-won')
        col.append(token)
      }
      col.setAttribute(
        'aria-label',
        say('第 ' + (i + 1) + ' 列', 'Column ' + (i + 1)) + ' · ' + values.join(' '),
      )
      board.append(col)
    }
    const footer = node('div', 'orbit-bottom')
    footer.append(node('p', 'orbit-rules', tip), controls)
    content.append(info, board, footer)
    panel.replaceChildren(content)
    if (phase !== 'ended') {
      const update = () => {
        const t = remaining()
        counter.textContent =
          String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0')
        counter.classList.toggle('orbit-danger', t <= 10)
      }
      update()
      tick = window.setInterval(update, 300)
    }
  }
  void lobby()
}
