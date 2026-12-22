import { msg } from '@mini/web-shared'
import { careerLimit, isCareer, milestones, type Career, type Milestone } from '@mini/contracts'
import { api, ApiError } from './player-api'
import './career.css'

const get = (id: string) => document.getElementById(id)!
const sheet = get('career') as HTMLDialogElement
const layout = sheet.querySelector<HTMLElement>('.career-layout')!
const scroll = sheet.querySelector<HTMLElement>('.career-scroll')!
const state = get('career-state')
const retry = get('career-retry')
const switches = Array.from(sheet.querySelectorAll<HTMLButtonElement>('.career-switch button'))
const marks: Record<Milestone, string> = {
  first: 'M6 20V4m0 1q4-3 8 0t6 0v9q-3 2-7 0t-7 0',
  half: 'M5 18a9 9 0 1 1 14 0H5Zm7-4 4-6m-5 7h2',
  variety: 'M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 16.5h5m-2.5-2.5v5',
  ten: 'M13 2 4 14h7l-1 8 10-13h-8z',
  perfect: 'm12 2 3.1 6.4 7 .9-5.1 5 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5.1-5 7-.9z',
  hundred: 'M7 4h10v6a5 5 0 0 1-10 0zM7 6H3q0 6 5 6m9-6h4q0 6-5 6m-4 3v5m-4 1h8',
}
let request: AbortController | undefined
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const el = document.createElement(tag)
  el.textContent = text
  el.className = cls
  return el
}
function selectTab(active: HTMLButtonElement) {
  for (const btn of switches) {
    btn.setAttribute('aria-pressed', String(active === btn))
    get(btn.getAttribute('aria-controls')!).hidden = btn !== active
  }
  scroll.scrollTop = 0
}
switches.forEach((btn) => (btn.onclick = () => selectTab(btn)))
get('career-close').onclick = () => sheet.close()
sheet.onclose = () => {
  if (sheet.open) return
  request?.abort()
  retry.onclick = null
}
function paint({ totals, records }: Career) {
  const badges = get('career-medals')
  badges.replaceChildren()
  let earned = 0
  for (const item of milestones) {
    const value = Math.min(totals[item.metric], item.target)
    const done = value === item.target
    if (done) earned++
    const tile = node('article', '', done ? 'earned' : '')
    tile.dataset.badge = item.id
    const mark = node('i')
    mark.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
      marks[item.id] +
      '"/></svg>'
    const track = node('progress')
    track.max = item.target
    track.value = value
    track.setAttribute('aria-label', item.title)
    tile.append(
      mark,
      node('strong', item.title),
      node('p', item.goal),
      track,
      node('small', done ? msg('已解锁') : value + ' / ' + item.target),
    )
    badges.append(tile)
  }
  sheet.querySelector('.career-count strong')!.textContent = earned + ' / ' + milestones.length
  layout.style.setProperty('--earned', (earned / milestones.length) * 360 + 'deg')
  get('career-rounds').textContent = String(totals.rounds)
  get('career-games').textContent = String(totals.games)
  get('career-perfects').textContent = String(totals.perfects)
  const list = get('career-list')
  list.replaceChildren()
  get('career-scope').textContent = records.length
    ? msg('最近挑战的 ') +
      (totals.games > careerLimit ? careerLimit + msg(' 款') : msg('游戏')) +
      msg(' · 最佳成绩按上次挑战的版本统计')
    : msg('还没有战绩。打开挑战榜，完成第一局挑战吧。')
  for (const game of records) {
    const row = node('li')
    const intro = node('div')
    intro.append(
      node('strong', game.title),
      node(
        'p',
        'v' +
          game.version +
          (game.current ? '' : msg(' · 历史版本')) +
          msg(' · 累计 ') +
          game.rounds +
          msg(' 局'),
      ),
    )
    const points = node('div')
    points.append(
      node('strong', msg('最佳 ') + game.best + ' / ' + game.maxScore),
      node('p', msg('上局 ') + game.latest + msg(' 分')),
    )
    row.append(intro, points)
    list.append(row)
  }
  selectTab(switches[0])
  layout.hidden = false
  state.hidden = true
}
async function load(owner: string) {
  request?.abort()
  const current = (request = new AbortController())
  layout.hidden = true
  state.hidden = false
  retry.hidden = true
  const message = state.querySelector('p')!
  message.textContent = msg('正在读取战绩…')
  try {
    const body: unknown = await api('/career', undefined, owner, false, 6000, current.signal)
    if (!sheet.open || current.signal.aborted) return
    if (!isCareer(body)) throw Error(msg('战绩数据暂时不可用'))
    paint(body)
  } catch (e) {
    if (!sheet.open || current.signal.aborted) return
    const stale = e instanceof ApiError && e.status === 401
    message.textContent = (e as Error).message
    retry.textContent = stale ? msg('刷新页面') : msg('重新加载')
    retry.hidden = false
    retry.onclick = () => (stale ? location.reload() : void load(owner))
  }
}
// This sheet is always opened above the account or leaderboard dialog, which holds the game paused.
export function openCareer(owner: string) {
  if (!owner || sheet.open) return
  sheet.showModal()
  void load(owner)
}
