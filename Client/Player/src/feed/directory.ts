import { msg } from '@mini/web-shared'
import { api } from '../features/player-api'
import {
  catalogPageSize,
  catalogQueryLength,
  isCatalog,
  isId,
  type DirectoryPage,
} from '@mini/contracts'
import { released, type Game } from './catalog'
import './directory.css'

type Page = { items: Game[]; revision: string; next: string | null }
type Cursor = string | null
type Selection = { query: string; favorites: boolean; history: Cursor[] }
export type DirectoryLocation = { view: Selection; revision: string; scroll: number }
class Changed extends Error {}
const control = <T extends HTMLElement = HTMLButtonElement>(id: string) =>
  document.getElementById(id) as T

async function read(params: Record<string, string>, signal?: AbortSignal): Promise<Page> {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (signal?.aborted) throw new Error('cancelled')
  signal?.addEventListener('abort', cancel)
  const timeout = window.setTimeout(cancel, 5000)
  try {
    const response = await fetch('/catalog.json?' + new URLSearchParams(params), {
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
    })
    if (response.status === 409) throw new Changed()
    if (!response.ok) throw new Error(msg('目录暂时不可用'))
    const data: unknown = await response.json()
    if (!isCatalog(data) || !data.directory) throw new Error(msg('无效目录'))
    return { ...data.directory, items: data.games.map(released) }
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
  }
}

export async function gamesById(ids: string[], signal: AbortSignal) {
  return ids.length ? (await read({ ids: ids.join(',') }, signal)).items : []
}

export class GameDirectory {
  items: Game[] = []
  private home!: Page
  private shownRevision = ''
  private featured = new Set<string>()
  private cursor: Cursor = null
  private view: Selection = { query: '', favorites: false, history: [null] }
  private root = control<HTMLElement>('directory')
  private input = control<HTMLInputElement>('find-game')
  private clear = control('clear-game')
  private status = this.root.querySelector<HTMLElement>('.browse-feedback')!
  private retry = control('retry-page')
  private pending?: AbortController
  private timer = 0
  private composing = false
  private lastSelection = 0
  constructor(
    private saved: Set<string>,
    private redraw: () => void,
    private reload: () => void,
    private notify: (text: string) => void,
    private actor = '',
  ) {
    this.root.hidden = false
    this.input.maxLength = catalogQueryLength
    this.input.addEventListener('compositionstart', () => {
      this.composing = true
      this.cancel()
    })
    this.input.addEventListener('compositionend', () => {
      this.composing = false
      this.search()
    })
    this.input.oninput = () => this.search()
    this.input.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        this.search(true)
        this.input.blur()
      }
    }
    this.clear.onclick = () => {
      this.input.value = ''
      this.search(true)
    }
    control('before-page').onclick = () => void this.move(-1)
    control('after-page').onclick = () => void this.move(1)
  }
  private async available(items: Game[], cancel?: AbortSignal) {
    if (
      (import.meta.env.VITE_PHASE !== 'p20' && import.meta.env.VITE_PHASE !== 'p18') ||
      !items.length ||
      !this.actor
    )
      return items
    const { ids } = await api<{ ids: string[] }>(
      '/preferences/available',
      { ids: items.map((v) => v.id) },
      this.actor,
      false,
      3500,
      cancel,
    )
    const accepted = new Set(ids)
    return items.filter((v) => accepted.has(v.id))
  }
  get favorites() {
    return this.view.favorites
  }
  get hasNext() {
    return !!this.cursor
  }
  get hasPrevious() {
    return this.view.history.length > 1
  }
  get searching() {
    return !!this.view.query
  }
  position(): DirectoryLocation | undefined {
    if (!this.home || this.view.history.length > 32) return
    return { revision: this.shownRevision, view: this.view, scroll: control('games').scrollTop }
  }
  async restore(location: DirectoryLocation) {
    if (!this.home || this.home.revision !== location?.revision) return
    const { view, scroll } = location
    if (
      !view ||
      typeof view.query !== 'string' ||
      view.query.length > catalogQueryLength ||
      typeof view.favorites !== 'boolean' ||
      !Array.isArray(view.history) ||
      !view.history.length ||
      view.history.length > 32 ||
      !view.history.every((v) => v === null || (typeof v === 'string' && v.length < 1024))
    )
      return
    if ((view.query || view.favorites || view.history.length > 1) && !(await this.open(view))) return
    this.input.value = view.query
    this.clear.hidden = !view.query
    control('games').scrollTop = scroll
  }
  invalidateMovement() {
    if (this.stepping) this.cancel()
  }
  private stepping = false
  async step(delta: number, loop: boolean) {
    if (this.pending || this.stepping) return false
    this.stepping = true
    try {
      return await (loop ? this.first() : this.move(delta))
    } finally {
      this.stepping = false
    }
  }
  private cancel() {
    clearTimeout(this.timer)
    this.pending?.abort()
    this.pending = undefined
    this.status.hidden = true
    this.root.removeAttribute('aria-busy')
  }
  private search(immediate = false) {
    this.clear.hidden = !this.input.value
    this.cancel()
    if (this.composing) return
    const show = () =>
      void this.open({ favorites: false, query: this.input.value.trim(), history: [null] })
    if (immediate) show()
    else this.timer = window.setTimeout(show, 280)
  }
  async filter(favorites: boolean) {
    this.input.value = ''
    this.clear.hidden = true
    return this.open({ favorites, query: '', history: [null] })
  }
  async move(delta: number) {
    if (this.pending) return false
    const history = this.view.history
    if ((delta < 0 && !this.hasPrevious) || (delta > 0 && !this.hasNext)) return false
    return this.open({
      ...this.view,
      history: delta < 0 ? history.slice(0, -1) : [...history, this.cursor],
    })
  }
  async first() {
    return this.open({ ...this.view, history: [null] })
  }
  private async load(view: Selection, signal: AbortSignal): Promise<Page> {
    let cursor = view.history.at(-1)
    if (view.favorites) {
      const start = Number(cursor ?? 0)
      const ids = Array.from(this.saved).filter(isId)
      const chunk = ids.slice(start, start + catalogPageSize)
      const page = chunk.length
        ? await read({ ids: chunk.join(',') }, signal)
        : { items: [], revision: this.home.revision, next: null }
      page.next = ids.length > start + chunk.length ? String(start + chunk.length) : null
      return page
    }
    if (!cursor && !view.query) return this.home
    do {
      const params: Record<string, string> = {}
      if (view.query) params.q = view.query
      if (cursor) params.cursor = cursor
      const page = await read(params, signal)
      if (!view.query) {
        if (page.revision !== this.home.revision) throw new Changed()
        page.items = await this.available(
          page.items.filter((game) => !this.featured.has(game.id)),
          signal,
        )
      }
      if (page.items.length || !page.next) return page
      cursor = page.next
    } while (!signal.aborted)
    throw new Error('cancelled')
  }
  private async open(view: Selection) {
    this.cancel()
    const pending = (this.pending = new AbortController())
    this.root.setAttribute('aria-busy', 'true')
    this.retry.hidden = true
    try {
      const result = await this.load(view, pending.signal)
      if (pending.signal.aborted) return false
      if (!view.query && !view.favorites && !result.items.length && view.history.length > 1) {
        // All remaining games were already promoted into the opening page.
        this.cursor = null
        this.root.querySelector<HTMLElement>('.page-buttons')!.hidden = !this.hasPrevious
        control('after-page').disabled = true
        this.redraw()
        return false
      }
      this.shownRevision = result.revision
      this.items = result.items
      this.view = view
      this.cursor = result.next
      this.root.querySelector<HTMLElement>('.page-buttons')!.hidden = !this.hasNext && !this.hasPrevious
      this.root.querySelector<HTMLElement>('.catalog-search')!.hidden = view.favorites
      control('page-no').textContent = String(view.history.length)
      control('before-page').disabled = !this.hasPrevious
      control('after-page').disabled = !this.hasNext
      this.redraw()
      control('games').scrollTop = 0
      return true
    } catch (e) {
      if (pending.signal.aborted) return false
      if (e instanceof Changed) {
        this.notify(msg('游戏库已更新，正在刷新列表'))
        this.reload()
        return false
      }
      this.status.hidden = false
      this.status.querySelector('span')!.textContent = msg('列表加载失败')
      this.retry.hidden = false
      this.retry.onclick = () => void this.open(view)
      if (!this.root.getClientRects().length) this.notify(msg('列表加载失败，请稍后重试'))
      return false
    } finally {
      if (this.pending === pending) {
        this.pending = undefined
        this.root.removeAttribute('aria-busy')
      }
    }
  }
  // The initial recommendation result contains IDs only. Resolve at most one
  // additional batch, then exclude those promoted cards from subsequent pages.
  async attach(first: Game[], meta: DirectoryPage, ranked: string[], id: string | null) {
    const selection = ++this.lastSelection
    if (this.home?.revision !== meta.revision) {
      this.cancel()
      const known = new Set(first.map((g) => g.id))
      const leading = ranked.slice(0, catalogPageSize)
      const extra = meta.next ? leading.filter((k) => !known.has(k) && isId(k)) : []
      let cards = first
      if (extra.length) {
        const other = await read({ ids: extra.join(',') }).catch(() => undefined)
        if (selection !== this.lastSelection) return
        if (other?.revision === meta.revision) {
          const order = new Map(ranked.map((k, i) => [k, i]))
          cards = first
            .concat(other.items)
            .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
        }
      }
      cards = await this.available(cards)
      if (selection !== this.lastSelection) return
      this.featured = new Set(cards.filter((g) => !known.has(g.id)).map((g) => g.id))
      this.home = { items: cards, ...meta }
      await this.first()
    }
    if (!id || !isId(id)) return
    const card =
      (this.shownRevision === meta.revision ? this.items.find((g) => g.id === id) : undefined) ??
      this.home.items.find((g) => g.id === id)
    if (card) return card
    const direct = await read({ ids: id })
    return direct.items[0]
  }
}
