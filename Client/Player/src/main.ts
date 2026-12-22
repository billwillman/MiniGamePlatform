import { installMultiplayer } from './features/multiplayer'
import { measure } from './features/work-actions'
import { initLanguage } from '@mini/web-shared'
import { msg } from '@mini/web-shared'
import { platformHandler } from './features/platform'
import { installSettings } from './features/preferences'
import { watchConnection } from './features/connection'
import { monitored } from './cache/catalog'
import './ui/shell.css'
import { GraphicsPanel } from './features/graphics'
import { icon, mountIcons } from './ui/icons'
import { NextGame } from './preload/next-game'
import { GameDirectory, type DirectoryLocation } from './feed/directory'
import { ChallengePanel } from './features/challenge'
import { challenge, recent, catalog, delivery, directory, online, type Game } from './feed/catalog'
import { PlayerAccount, api, gamePath } from './features/player-api'
import { CommunityPanel, notify, installCommunity } from './features/community'
import { RecentPanel } from './features/recent'
import { LiveCard } from './bridge/progress'
import { attachGesture } from './feed/gesture'
import { GameSession, Sound, type Handlers, type State } from '@mini/web-shared'

initLanguage()
if (import.meta.env.VITE_NEXT === '1') installMultiplayer()
let measured: ReturnType<typeof measure> | undefined
let measuredFirst = false
const advanced = import.meta.env.VITE_PHASE === 'p20' || import.meta.env.VITE_PHASE === 'p18'
const deviceLab =
  import.meta.env.VITE_P50 === '1' && new URLSearchParams(location.search).get('deviceLab') === '1'
const testRoom = import.meta.env.VITE_P50 === '1' && new URLSearchParams(location.search).has('playtest')
let settings: HTMLDialogElement | undefined
const el = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!
const button = (id: string) => el<HTMLButtonElement>('#' + id)
const stage = el('#stage'),
  frames = el('.frames'),
  message = el('#message')
const dialog = el<HTMLDialogElement>('dialog')
const library = el<HTMLDialogElement>('#library-sheet')
const graphicsPanel = new GraphicsPanel(stage, sync)
const compact = matchMedia(
  '(max-width:760px), (max-aspect-ratio: 1/1), (orientation:landscape) and (max-height:530px)',
)
const filters = document.querySelectorAll<HTMLButtonElement>('[data-filter]')
const sound = new Sound()
const account = new PlayerAccount()
const continuing = import.meta.env.VITE_P50 === '1'
type FeedReturn = { id: string; actor: string; page?: DirectoryLocation }
function rememberFeed() {
  if (
    !continuing ||
    !current ||
    testRoom ||
    !session ||
    session.state === 'loading' ||
    session.state === 'error'
  )
    return
  const feed: FeedReturn = { id: current.id, actor: account.actor, page: shelf?.position() }
  try {
    history.replaceState({ ...history.state, feed }, '')
  } catch {}
}
const board = new ChallengePanel(
  sync,
  (duration) => {
    if (paused() || !session?.supportsChallenge || session.state !== 'demo') return false
    if (!sound.muted) sound.enable()
    session.play(undefined, duration)
    return isPlaying()
  },
  exitPlay,
)
let recentPanel: RecentPanel | undefined
let panel: CommunityPanel | undefined,
  card: LiveCard | undefined,
  resumable = false
let games: Game[] = [],
  current: Game | undefined,
  session: GameSession | undefined
let savedOnly = false
let standby: NextGame | undefined
let shelf: GameDirectory | undefined
let activePane: HTMLElement | undefined
let dragging = false
let rendered: Game[] = []
let entered = performance.now()
let qa: import('./features/device-check').DeviceCheck | undefined
function paused() {
  return (
    document.hidden ||
    settings?.open === true ||
    qa?.open === true ||
    dialog.open ||
    library.open ||
    !!recentPanel?.open ||
    board.open ||
    graphicsPanel.open ||
    !!panel?.open
  )
}
let connected = true
function schedule() {
  if (!standby || !connected) return
  const items = list()
  const index = items.findIndex((g) => g.id === current?.id)
  const next =
    !items.length || ((shelf?.hasNext || shelf?.hasPrevious) && index === items.length - 1)
      ? undefined
      : items[(index + 1) % items.length]
  standby.plan(
    next?.id === current?.id ? undefined : next,
    compact.matches,
    paused() || dragging || session?.state !== 'demo',
    isPlaying(),
    index >= 0 && items.length > 2 && (index + 2 < items.length || !shelf?.hasNext)
      ? items[(index + 2) % items.length]
      : undefined,
  )
}
let request = 0
const saved = new Set<string>()
const storageKey = 'flipplay.favorites.v1'
try {
  const items: unknown = JSON.parse(localStorage.getItem(storageKey) || '[]')
  if (Array.isArray(items)) for (const id of items) if (typeof id === 'string') saved.add(id)
} catch {
  /* Private mode retains favorites in memory. */
}
mountIcons()
function sync() {
  const stopped = paused()
  if (stopped) cancelGesture()
  session?.sync(stopped)
  card?.pause(stopped || board.playing)
  schedule()
}
function setTitle(target: HTMLButtonElement, text: string) {
  target.title = text
  target.setAttribute('aria-label', text)
}
function soundUI() {
  const btn = button('sound')
  icon(btn, sound.muted ? 'muted' : 'sound')
  setTitle(btn, sound.muted ? msg('开启声音') : msg('静音'))
  btn.setAttribute('aria-pressed', String(!sound.muted))
}
function focusMode(enabled: boolean) {
  document.body.classList.toggle('focus', enabled)
  icon(button('zoom'), enabled ? 'shrink' : 'expand')
  setTitle(button('zoom'), enabled ? msg('退出专注模式') : msg('专注模式'))
}
function stateChange(state: State, reason = '') {
  if (delivery && state === 'demo' && stage.dataset.state === 'loading') {
    stage.dataset.readyMs = String(Math.round(performance.now() - entered))
    // Some mobile browsers prohibit history writes once pagehide has started.
    rememberFeed()
  }
  measured?.(state)
  stage.dataset.state = state
  if (state === 'error') {
    standby?.drop()
    schedule()
  } else if (state !== 'loading') schedule()
  if (state === 'loading' || state === 'error') board.reset()
  button('rank').hidden = !(
    challenge &&
    state === 'demo' &&
    session?.supportsChallenge &&
    current?.challenge
  )
  if (board.playing) card?.pause(true)
  else card?.change(state)
  const playing = state === 'play'
  if (recentPanel) {
    button('recent').hidden = playing || state === 'loading'
    if (playing && current && !board.playing) recentPanel.record(current.id)
  }
  el('#mode').textContent = {
    loading: msg('正在加载'),
    error: msg('加载失败'),
    play: msg('游玩中'),
    demo: msg('自动演示'),
  }[state]
  el('#play span').textContent = playing
    ? msg('退出游玩')
    : resumable
      ? msg('继续游戏')
      : msg('开始游戏')
  if (board.playing) {
    board.clock(current!.challenge!.durationMs)
    el('#play span').textContent = msg('放弃挑战')
    el('#score').textContent = '0'
  }
  button('exit').textContent = board.playing ? msg('放弃挑战') : msg('退出游玩')
  icon(el('#play i'), playing ? 'exit' : 'play')
  button('play').disabled = state === 'error' || !current
  button('favorite').disabled = !current
  button('exit').hidden = !playing
  el('#reason').textContent = reason
  message.hidden = state !== 'error'
  el('#touch').setAttribute(
    'aria-label',
    playing ? current?.hint || msg('游戏操作') : msg('点击接管游戏'),
  )
}
const list = () => shelf?.items ?? (savedOnly ? games.filter((g) => saved.has(g.id)) : games)
function renderList() {
  if (shelf) savedOnly = shelf.favorites
  filters.forEach((btn) =>
    btn.setAttribute('aria-pressed', String(savedOnly === (btn.dataset.filter === 'saved'))),
  )
  const items = list()
  const tiles = el('#games')
  if (items.length && items === rendered) {
    const previous = tiles.querySelector('[aria-current="true"]')
    previous?.setAttribute('aria-current', 'false')
    if (current)
      tiles.children[items.findIndex((g) => g.id === current?.id)]?.setAttribute('aria-current', 'true')
  } else {
    rendered = items
    tiles.replaceChildren()
    for (const game of items) {
      const tile = document.createElement('button')
      tile.className = 'tile'
      tile.setAttribute('aria-current', String(game.id === current?.id))
      const image = new Image()
      if (delivery) {
        image.loading = 'lazy'
        image.decoding = 'async'
      }
      image.src = game.cover
      image.alt = ''
      const title = document.createElement('strong')
      title.append(el('.status .eq').cloneNode(true), game.title)
      tile.append(image, title)
      tile.onclick = () => {
        if (library.open) library.close()
        if (game.url !== current?.url)
          select(game, items.indexOf(game) > items.findIndex((g) => g.id === current?.id) ? 1 : -1)
        if (matchMedia('(max-width:760px), (max-aspect-ratio: 1/1)').matches) window.scrollTo(0, 0)
      }
      tiles.append(tile)
    }
    if (!items.length) {
      const empty = document.createElement('div')
      empty.className = 'empty'
      empty.textContent = shelf?.searching
        ? msg('未找到匹配的游戏\n试试其他名称或类型')
        : savedOnly
          ? msg('还没有收藏\n点击游戏旁的爱心即可加入')
          : msg('暂无上架游戏')
      tiles.append(empty)
    }
  }
  schedule()
  const favorite = !!current && saved.has(current.id)
  if (current?.snapshot && !compact.matches)
    tiles.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  setTitle(button('favorite'), favorite ? msg('取消收藏') : msg('收藏'))
  button('favorite').setAttribute('aria-pressed', String(favorite))
  button('prev').disabled = button('next').disabled =
    (!items.length || (items.length === 1 && items[0].url === current?.url)) &&
    !shelf?.hasNext &&
    !shelf?.hasPrevious
}
function select(game: Game, direction = 0) {
  if (game.snapshot) {
    void boot(game.id, direction)
    return
  }
  mount(game, direction)
}
function mount(game: Game, direction = 0, launch = false) {
  if (import.meta.env.VITE_NEXT === '1') {
    measured = measure(measuredFirst ? 'switch' : 'first')
    measuredFirst = true
  }
  request++
  cancelGesture()
  session?.dispose()
  session = undefined
  current = game
  qa?.attach(game)
  graphicsPanel.attach(game)
  const previous = activePane
  const warm = standby?.take(game)
  const pane = warm?.pane ?? document.createElement('div')
  activePane = pane
  if (delivery) stage.dataset.load = warm ? (warm.session.state === 'demo' ? 'warm' : 'pending') : 'cold'
  pane.className = 'pane'
  pane.style.backgroundImage = 'url("' + game.cover + '")'
  for (const child of Array.from(frames.children))
    if (child !== previous && child !== pane) child.remove()
  if (!warm) frames.append(pane)
  if (direction && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const opts = { duration: 300, easing: 'cubic-bezier(.18,.75,.24,1)' }
    if (previous) {
      previous
        .animate(
          [{ transform: 'translateY(0)' }, { transform: 'translateY(' + -direction * 100 + '%)' }],
          opts,
        )
        .finished.then(
          () => previous.remove(),
          () => previous.remove(),
        )
    }
    pane.animate(
      [{ transform: 'translateY(' + direction * 100 + '%)' }, { transform: 'translateY(0)' }],
      opts,
    )
  } else previous?.remove()
  el('#title').textContent = game.title
  el('#genre').textContent = game.genre
  el('#hint').textContent = game.hint
  el('#controls').textContent = game.hint
  el('#score').textContent = '0'
  document.documentElement.style.setProperty('--accent', game.accent)
  stateChange('loading')
  const handlers: Handlers = {
    platform: advanced
      ? platformHandler(
          game,
          () => account.actor,
          () => card?.runId,
        )
      : undefined,
    frames: qa?.frames,
    drawn: qa?.drawn,
    preference: () => graphicsPanel.preference,
    visibleBottom: () => graphicsPanel.visibleBottom(),
    renderer: (active, reason) => {
      graphicsPanel.show(active, reason)
      qa?.renderer(active)
    },
    change: (state, reason) => {
      stateChange(state, reason)
      if (state === 'demo' && stage.dataset.readyMs) qa?.ready(Number(stage.dataset.readyMs))
      if (launch && state === 'demo') {
        launch = false
        if (card?.canResume && !resumable) notify(msg('当前版本不支持读取存档'))
        else void play()
      }
    },
    ready: (progress) => card?.ready(progress),
    restore: () => card?.restore(),
    challenge: (score, remaining) => board.tick(score, remaining),
    checkpoint: (data, score, finished) => {
      if (!card) return
      card.checkpoint(data, score, finished)
      if (finished) {
        exitPlay()
        notify(msg('本局完成 · ') + score + msg(' 分'))
      }
    },
    score: (n) => {
      el('#score').textContent = String(n)
    },
  }
  if (warm) {
    session = warm.session
    session.activate(handlers, paused())
  } else session = new GameSession(pane, game, sound, handlers)
  sync()
  renderList()
  void panel?.attach(game).catch(() => {})
}
async function step(delta: number) {
  let items = list()
  if (!current) return
  const i = items.findIndex((g) => g.id === current?.id)
  const boundary =
    shelf &&
    ((delta === 1 && i === items.length - 1 && shelf.hasNext) ||
      (delta === -1 && i === 0 && shelf.hasPrevious))
  const loop = shelf && delta === 1 && i === items.length - 1 && shelf.hasPrevious && !shelf.hasNext
  if (shelf && (boundary || loop)) {
    const token = request
    const moved = await shelf.step(delta, !!loop)
    if (!moved || token !== request) return
    items = list()
    const candidate = items[delta > 0 ? 0 : items.length - 1]
    if (candidate && candidate.url !== current.url) select(candidate, delta)
    return
  }
  if (!items.length) return
  const next = items[i < 0 ? 0 : (i + delta + items.length) % items.length]
  if (next.url !== current.url) select(next, delta)
}
async function play(tap?: { x: number; y: number }) {
  qa?.begin()
  if (!sound.muted) sound.enable()
  const target = session
  if (card && account.actor) await card.settled()
  if (target !== session || paused()) return
  session?.play(tap)
}
function exitPlay() {
  const timed = board.playing
  board.playing = false
  cancelGesture()
  session?.demo()
  if (timed) sync()
}
function isPlaying() {
  return session?.state === 'play'
}
const cancelGesture = attachGesture(el('#touch'), {
  isPlaying,
  switchBy: step,
  play,
  input: (phase, p) => session?.input(phase, p),
})
el('#touch').addEventListener('gotpointercapture', () => {
  dragging = true
  schedule()
})
el('#touch').addEventListener('lostpointercapture', () => {
  dragging = false
  schedule()
})
button('prev').onclick = () => step(-1)
button('next').onclick = () => step(1)
button('play').onclick = () => (isPlaying() ? exitPlay() : play())
button('rank').onclick = () => {
  if (current && challenge && session?.state === 'demo') board.show(current, account.actor)
}
button('exit').onclick = exitPlay
button('zoom').onclick = () => focusMode(!document.body.classList.contains('focus'))
if (continuing && !window.AudioContext) {
  button('sound').disabled = true
  setTitle(button('sound'), msg('浏览器不支持声音'))
}
button('sound').onclick = () => {
  sound.toggle()
  soundUI()
  sync()
}
button('guide').onclick = () => {
  dialog.showModal()
  sync()
}
button('close').onclick = () => dialog.close()
dialog.onclose = sync
function openLibrary() {
  el('#library-title').textContent = savedOnly ? msg('我的收藏') : msg('游戏列表')
  if (shelf) library.append(el('#directory'))
  if (standby) library.append(button('preload'))
  library.append(el('#games'))
  library.showModal()
  library.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  sync()
}
button('library').onclick = openLibrary
button('dismiss').onclick = () => library.close()
library.onclose = () => {
  el('aside').append(el('#directory'), el('#games'), button('preload'))
  sync()
}
compact.addEventListener('change', () => {
  if (!compact.matches && library.open) library.close()
  schedule()
})
button('retry').onclick = () => void boot(current?.id)
function changedFavorites() {
  if (shelf?.favorites) void shelf.filter(true)
  else renderList()
}
button('favorite').onclick = async () => {
  if (!current) return
  if (account.actor) {
    const game = current.id
    const on = !saved.has(game)
    button('favorite').disabled = true
    try {
      await api(gamePath(game) + '/reactions', { kind: 'favorite', on }, account.actor)
      if (on) saved.add(game)
      else saved.delete(game)
      changedFavorites()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      button('favorite').disabled = !current
    }
    return
  }
  if (saved.has(current.id)) saved.delete(current.id)
  else saved.add(current.id)
  try {
    localStorage.setItem(storageKey, JSON.stringify([...saved]))
  } catch {
    /* memory only */
  }
  changedFavorites()
}
filters.forEach(
  (btn) =>
    (btn.onclick = async () => {
      const useSaved = btn.dataset.filter === 'saved'
      if (shelf) {
        if (!(await shelf.filter(useSaved))) return
      } else {
        savedOnly = useSaved
        renderList()
      }
      if (savedOnly && list().length && !list().some((g) => g.id === current?.id)) select(list()[0], 1)
      if (savedOnly && !list().length) {
        if (compact.matches) openLibrary()
        else el('#games').scrollIntoView({ block: 'nearest' })
      }
    }),
)
document.addEventListener('visibilitychange', sync)
window.addEventListener('pagehide', () => {
  rememberFeed()
  shelf?.invalidateMovement()
  request++
  board.reset()
  standby?.drop()
  card?.close(false)
  card = undefined
  session?.dispose()
  sound.silence()
})
window.addEventListener('pageshow', (e) => {
  if (e.persisted && current) select(current)
})
window.addEventListener('keydown', (e) => {
  if (testRoom || deviceLab) return
  if (
    qa?.open ||
    e.target instanceof HTMLInputElement ||
    recentPanel?.open ||
    board.open ||
    graphicsPanel.open ||
    dialog.open ||
    library.open ||
    panel?.open ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey
  )
    return
  if (e.key === 'Escape') {
    if (isPlaying()) exitPlay()
    else focusMode(false)
    return
  }
  if (
    (e.code === 'Enter' || (e.code === 'Space' && e.target === el('#touch') && !isPlaying())) &&
    !(e.target instanceof HTMLButtonElement)
  ) {
    e.preventDefault()
    play()
    return
  }
  const direction = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
  if (direction && !isPlaying()) {
    e.preventDefault()
    if (!e.repeat) step(direction)
  }
  if (isPlaying() && ['ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
    e.preventDefault()
    if (!e.repeat) session?.input('down', { x: e.code === 'ArrowLeft' ? 0 : 1, y: 0.5 })
  }
})
window.addEventListener('keyup', (e) => {
  if (['ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) session?.input('up', { x: 0.5, y: 0.5 })
})
function makeCard(game: Game) {
  const next = new LiveCard(
    game,
    account.actor,
    (message, resume) => {
      if (card !== next) return
      el('#cloud').textContent = message
      resumable = resume
      if (!isPlaying()) el('#play span').textContent = resume ? msg('继续游戏') : msg('开始游戏')
    },
    notify,
  )
  return next
}
async function prepareRecent(game: Game, needsSave: boolean) {
  const token = request
  const next = makeCard(game)
  await next.prepare()
  if (next.unavailable) throw Error(msg('无法确认云存档，请刷新后重试'))
  if (needsSave && !next.canResume) throw Error(msg('云存档已变化，请刷新列表'))
  return () => {
    if (token !== request) return
    shelf?.invalidateMovement()
    entered = performance.now()
    card?.close(false)
    card = next
    resumable = false
    el('#cloud').textContent = ''
    mount(game, 0, true)
  }
}
async function boot(
  id = new URLSearchParams(location.search).get('game'),
  direction = 0,
  returning?: FeedReturn,
) {
  shelf?.invalidateMovement()
  entered = performance.now()
  standby?.selecting(id)
  const token = ++request
  card?.close(!!direction)
  card = undefined
  resumable = false
  el('#cloud').textContent = ''
  cancelGesture()
  session?.dispose()
  session = undefined
  current = list().find((g) => g.id === id) ?? games.find((g) => g.id === id)
  stateChange('loading')
  button('play').disabled = true
  try {
    const refreshed = await catalog()
    if (monitored)
      watchConnection((available) => {
        connected = available
        if (!available) standby?.drop()
        else schedule()
      })
    if (token !== request) return
    if (online) {
      if (games !== refreshed) await account.arrange(refreshed)
      if (token !== request) return
      if (!panel) {
        if (account.actor) {
          saved.clear()
          for (const id of account.identity.favorites) saved.add(id)
        }
        panel = new CommunityPanel(account, sync, async () => {
          if (isPlaying()) exitPlay()
          await card?.settled()
        })
        if (advanced) {
          installCommunity(panel, (id) => boot(id))
          settings = installSettings(account, () => current, sync)
        }
      }
    }
    if (recent)
      recentPanel ??= new RecentPanel(
        account.actor,
        sync,
        async () => {
          await card?.settled()
        },
        prepareRecent,
      )
    if (delivery) standby ??= new NextGame(frames, sound, schedule)
    games = refreshed
    let picked: Game | undefined
    if (directory) {
      shelf ??= new GameDirectory(saved, renderList, refreshDirectory, notify, account.actor)
      const resume =
        returning?.actor === account.actor && typeof returning.id === 'string' ? returning : undefined
      picked = await shelf.attach(games, directory, account.recommended, resume?.id ?? id)
      if (token !== request) return
      if (picked && resume?.page) await shelf.restore(resume.page)
      if (token !== request) return
      if (
        advanced &&
        account.actor &&
        !picked &&
        !list().length &&
        !shelf.favorites &&
        !shelf.searching
      ) {
        frames.replaceChildren()
        activePane = undefined
        current = undefined
        renderList()
        stateChange('error', msg('暂无推荐，试试发现页或调整推荐偏好'))
        return
      }
      if (token !== request) return
    }
    if (!games.length && !picked) {
      current = undefined
      frames.replaceChildren()
      activePane = undefined
      renderList()
      stateChange('error', msg('暂无上架游戏，请稍后再试'))
      return
    }
    const game = picked ?? games.find((g) => g.id === id) ?? list()[0] ?? games[0]
    if (online) {
      const next = makeCard(game)
      await next.prepare()
      if (token !== request) return
      card = next
    }
    mount(game, direction)
  } catch {
    if (token !== request) return
    stateChange('error', msg('未能加载游戏列表'))
  }
}
async function refreshDirectory() {
  const token = request
  try {
    const fresh = await catalog()
    if (token !== request || !directory || !shelf) return
    await account.arrange(fresh)
    if (token !== request) return
    games = fresh
    await shelf.attach(games, directory, account.recommended, null)
  } catch {
    notify(msg('刷新失败，请稍后重试'))
  }
}
async function startPlayer() {
  if (deviceLab) return (await import('./features/device-lab')).deviceLab()
  if (testRoom) return (await import('./features/sandbox-room')).playtest()
  if (import.meta.env.VITE_P39 === '1') document.documentElement.classList.add('lean-stage')
  if (new URLSearchParams(location.search).get('qa') === '1') {
    try {
      const { DeviceCheck } = await import('./features/device-check')
      qa = new DeviceCheck(sync)
    } catch {
      notify(msg('验收面板加载失败，仍可正常游玩'))
    }
  }
  await boot(undefined, 0, continuing ? history.state?.feed : undefined)
}
void startPlayer()
