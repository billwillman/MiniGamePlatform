import { historyRows, clearHistory } from './work-social'
import { node, button as action } from './community-ui'
import { say } from '@mini/web-shared'
import { msg } from '@mini/web-shared'
import { isId, isRecentPage, recentLimit } from '@mini/contracts'
import { released, type Game } from '../feed/catalog'
import { gamesById } from '../feed/directory'
import { icon } from '../ui/icons'
import { api } from './player-api'
import './recent.css'

const key = 'flipplay.recent.v1'
type Visit = { id: string; playedAt: number }
type Item = { game: Game; playedAt: number; score: number | null; revision: string }
type Prepare = (game: Game, needsSave: boolean) => Promise<() => void>
const button = (id: string) => document.getElementById(id) as HTMLButtonElement

// Guest history has no account identifiers, save contents or version URLs.
class GuestVisits {
  private memory: Visit[] = []
  private local = true
  read() {
    if (this.local) {
      try {
        const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
        const seen = new Set<string>()
        this.memory = []
        if (Array.isArray(data))
          for (const entry of data) {
            if (
              !isId(entry?.id) ||
              seen.has(entry.id) ||
              !Number.isSafeInteger(entry.playedAt) ||
              entry.playedAt <= 0 ||
              entry.playedAt > 8640000000000000
            )
              continue
            this.memory.push({ id: entry.id, playedAt: entry.playedAt })
            seen.add(entry.id)
            if (seen.size === recentLimit) break
          }
      } catch {
        this.local = false
      }
    }
    return this.memory
  }
  private store(visits: Visit[]) {
    this.memory = visits.slice(0, recentLimit)
    if (this.local)
      try {
        localStorage.setItem(key, JSON.stringify(this.memory))
      } catch {
        this.local = false
      }
  }
  add(id: string) {
    this.store([{ id, playedAt: Date.now() }, ...this.read().filter((row) => row.id !== id)])
  }
  hide(item: Item) {
    const all = this.read()
    if (all.some((row) => row.id === item.game.id && row.playedAt !== item.playedAt))
      throw Error(msg('游玩记录已更新，请刷新列表'))
    this.store(all.filter((row) => row.id !== item.game.id))
  }
  get persistent() {
    return this.local
  }
}

function labelTime(at: number) {
  const date = new Date(at),
    now = new Date()
  if (Math.abs(Date.now() - at) < 60000) return msg('刚刚')
  if (date.toDateString() === now.toDateString()) return msg('今天 ') + date.toTimeString().slice(0, 5)
  return date.toLocaleDateString('zh-CN', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
}

export class RecentPanel {
  private trigger = button('recent')
  private sheet = document.querySelector<HTMLDialogElement>('#recent-sheet')!
  private source = document.getElementById('recent-source')!
  private list = document.getElementById('recent-list')!
  private status = document.getElementById('recent-status')!
  private retry = button('recent-retry')
  private manage = button('recent-manage')
  private guest = new GuestVisits()
  private items: Item[] = []
  private editing = false
  private pending?: AbortController
  get open() {
    return this.sheet.open
  }
  constructor(
    private actor: string,
    sync: () => void,
    private settle: () => Promise<void>,
    private prepare: Prepare,
  ) {
    document.body.classList.add('with-recent')
    this.trigger.hidden = false
    this.trigger.onclick = () => {
      if (this.open) return
      this.pending?.abort()
      this.pending = undefined
      if (import.meta.env.VITE_NEXT === '1') {
        this.sheet.querySelector('.work-links')?.remove()
        const rows = historyRows(this.actor)
        if (rows.length) {
          const history = node('div', 'work-links')
          history.append(
            node('strong', '', say('社区试玩 · 本机', 'Community · On device')),
            action(say('清空', 'Clear'), () => {
              clearHistory(this.actor)
              history.remove()
            }),
          )
          for (const row of rows)
            history.append(action(row.title, () => location.assign('/p/' + row.id)))
          this.source.before(history)
        }
      }
      this.sheet.showModal()
      sync()
      void this.load()
    }
    button('recent-close').onclick = () => this.sheet.close()
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.open) this.sheet.close()
    })
    this.sheet.onclose = () => {
      if (this.open) return
      this.pending?.abort()
      this.pending = undefined
      this.sheet.removeAttribute('aria-busy')
      this.items = []
      this.list.replaceChildren()
      sync()
    }
    this.retry.onclick = () => void this.load()
    this.manage.onclick = () => {
      if (this.pending) return
      this.editing = !this.editing
      this.paint()
    }
  }
  record(id: string) {
    if (!this.actor) this.guest.add(id)
  }
  private message(text = '', retry = false) {
    this.status.hidden = !text
    this.status.querySelector('span')!.textContent = text
    this.retry.hidden = !retry
  }
  private async read(signal: AbortSignal): Promise<Item[]> {
    if (this.actor) {
      await this.settle()
      if (signal.aborted) return []
      const result = await api<unknown>('/recent', undefined, this.actor, false, 5000, signal)
      if (!isRecentPage(result)) throw Error(msg('游玩记录暂时不可用'))
      return result.games.map((row) => ({
        game: released(row),
        playedAt: row.playedAt,
        score: row.score,
        revision: row.revision,
      }))
    }
    const visits = this.guest.read()
    const games = await gamesById(
      visits.map((v) => v.id),
      signal,
    )
    const index = new Map(games.map((g) => [g.id, g]))
    return visits.flatMap((v) => {
      const game = index.get(v.id)
      return game ? [{ game, playedAt: v.playedAt, score: null, revision: '' }] : []
    })
  }
  private async load() {
    if (this.pending) return
    this.editing = false
    this.items = []
    this.list.replaceChildren()
    this.list.scrollTop = 0
    this.manage.hidden = true
    this.source.textContent = ''
    await this.task(msg('正在读取最近游玩的游戏…'), async (signal) => {
      const items = await this.read(signal)
      return () => {
        this.items = items
        this.paint()
      }
    })
  }
  // Do not let a delayed read or launch act on a newly opened dialog.
  private async task(text: string, work: (signal: AbortSignal) => Promise<() => void>) {
    if (this.pending || !this.open) return
    const job = (this.pending = new AbortController())
    this.sheet.setAttribute('aria-busy', 'true')
    this.message(text)
    try {
      const finish = await work(job.signal)
      if (!job.signal.aborted && this.open) {
        this.message()
        finish()
      }
    } catch (error) {
      if (!job.signal.aborted && this.open)
        this.message(
          error instanceof Error && error.name === 'Error'
            ? error.message
            : msg('暂时无法读取，请稍后重试'),
          true,
        )
    } finally {
      if (job === this.pending) {
        this.pending = undefined
        this.sheet.removeAttribute('aria-busy')
      }
    }
  }
  private choose(item: Item) {
    if (!this.editing) {
      void this.task(msg('正在检查游戏版本和进度…'), async (signal) => {
        const [game] = await gamesById([item.game.id], signal)
        if (!game || game.snapshot !== item.game.snapshot)
          throw Error(msg('游戏已更新或下架，请刷新列表'))
        const launch = await this.prepare(game, item.score !== null)
        return () => {
          this.sheet.close()
          launch()
        }
      })
      return
    }
    void this.task(msg('正在移除…'), async () => {
      if (this.actor)
        await api('/recent/hide', { game: item.game.id, revision: item.revision }, this.actor)
      else this.guest.hide(item)
      return () => {
        this.items = this.items.filter((row) => item !== row)
        this.paint()
      }
    })
  }
  private paint() {
    if (!this.items.length) this.editing = false
    this.manage.hidden = !this.items.length
    this.manage.textContent = this.editing ? msg('完成') : msg('管理')
    this.manage.setAttribute('aria-pressed', String(this.editing))
    this.source.textContent = this.editing
      ? msg('移出列表后，收藏和存档仍会保留。')
      : this.actor
        ? msg('已同步到当前账号 · 按最近开局排序')
        : this.guest.persistent
          ? msg('仅在本机记录游戏 · 登录后可同步进度')
          : msg('当前浏览器仅保留本页的游玩记录')
    this.list.replaceChildren()
    if (!this.items.length) {
      const empty = document.createElement('div')
      empty.className = 'recent-empty'
      const symbol = document.createElement('i')
      icon(symbol, 'history')
      const title = document.createElement('strong')
      title.textContent = msg('还没有游玩记录')
      empty.append(symbol, title, msg('开始游戏后，可以从这里快速返回。'))
      this.list.append(empty)
      return
    }
    for (const item of this.items) {
      const row = document.createElement('article')
      row.dataset.game = item.game.id
      const cover = new Image()
      cover.src = item.game.cover
      cover.loading = 'lazy'
      cover.alt = ''
      const info = document.createElement('div')
      const name = document.createElement('strong')
      name.textContent = item.game.title
      name.title = item.game.title
      const meta = document.createElement('small')
      meta.textContent =
        labelTime(item.playedAt) +
        ' · ' +
        (item.score === null ? item.game.genre : msg('云存档 ') + item.score + msg(' 分'))
      info.append(name, meta)
      const action = document.createElement('button')
      const text = this.editing ? msg('移除') : item.score !== null ? msg('继续') : msg('去玩')
      action.setAttribute('aria-label', text + ' ' + item.game.title)
      if (this.editing) action.className = 'recent-hide'
      else {
        const play = document.createElement('i')
        icon(play, 'play')
        action.append(play)
      }
      action.append(text)
      action.onclick = () => this.choose(item)
      row.append(cover, info, action)
      this.list.append(row)
    }
  }
}
