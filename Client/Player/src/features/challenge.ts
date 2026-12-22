import { msg } from '@mini/web-shared'
import { openCareer } from './career'
import { career } from '../feed/catalog'
import { milestones, type Settlement, type ChallengeAttempt, type ChallengeBoard } from '@mini/contracts'
import type { Game } from '../feed/catalog'
import { api, ApiError } from './player-api'
import './challenge.css'

const get = (id: string) => document.getElementById(id)!
const button = (id: string) => get(id) as HTMLButtonElement
const sheet = get('board') as HTMLDialogElement
const list = get('board-list'),
  status = get('board-status'),
  result = get('board-result')
const action = button('board-start'),
  login = button('board-login'),
  best = get('board-best')
type Round = { attempt?: string; score: number }

export class ChallengePanel {
  playing = false
  private game!: Game
  private owner = ''
  private pending?: Round
  private attempt?: string
  private task?: AbortController
  private retry?: () => void

  constructor(
    private sync: () => void,
    private start: (duration: number) => boolean,
    private leave: () => void,
  ) {
    button('board-career').onclick = () => openCareer(this.owner)
    button('board-close').onclick = () => sheet.close()
    sheet.onclose = () => {
      if (this.open) return
      this.task?.abort()
      this.sync()
    }
    login.onclick = () => {
      sheet.close()
      button('account').click()
    }
    action.onclick = () => {
      if (this.retry) this.retry()
      else void this.begin()
    }
  }

  get open() {
    return sheet.open
  }
  reset() {
    this.playing = false
    this.task?.abort()
    this.attempt = undefined
    this.pending = undefined
    if (sheet.open) sheet.close()
  }
  private get path() {
    return '/leaderboards/' + this.game.id
  }
  private busy(label: string) {
    this.task?.abort()
    this.task = new AbortController()
    action.disabled = true
    action.textContent = label
    this.retry = undefined
    return this.task.signal
  }
  private prompt(message: string) {
    status.hidden = !message
    status.textContent = message
  }
  private fail(error: unknown, retry: () => void) {
    this.prompt((error as Error).message)
    const permanent = error instanceof ApiError && [400, 401, 403, 404, 409].includes(error.status)
    if (permanent) {
      this.pending = undefined
      this.retry = () => location.reload()
      action.textContent = msg('刷新页面')
    } else {
      this.retry = retry
      action.textContent = this.pending ? msg('重试提交') : msg('重新尝试')
    }
    action.disabled = false
  }
  show(game: Game, owner: string, round?: Round) {
    if (!game.challenge || !game.snapshot || sheet.open) return
    this.owner = owner
    this.game = game
    ;(get('board-cover') as HTMLImageElement).src = game.cover
    get('board-game').textContent = game.title
    get('board-rule').textContent =
      game.challenge.durationMs / 1000 + msg(' 秒 · 满分 ') + game.challenge.maxScore
    login.hidden = !!owner
    button('board-career').hidden = !(career && owner)
    get('board-earned').hidden = true
    best.hidden = !owner
    best.textContent = msg('我的最佳  —')
    list.replaceChildren()
    const score = round?.score ?? this.pending?.score
    result.hidden = score === undefined
    result.textContent =
      (owner ? msg('本局 ') : msg('练习 ')) +
      (score ?? 0) +
      msg(' 分') +
      (owner ? '' : msg(' · 登录后挑战可上榜'))
    sheet.showModal()
    this.sync()
    sheet.querySelector('.board-body')!.scrollTop = 0
    sheet.querySelector('.board-ranking')!.scrollTop = 0
    void this.load()
  }

  private async load() {
    button('board-career').disabled = !!this.pending
    const signal = this.busy(this.pending ? msg('提交中…') : msg('加载中…'))
    this.prompt(this.pending ? msg('正在确认本局成绩…') : msg('正在读取榜单…'))
    try {
      if (this.pending) {
        const saved = await api<Settlement>(
          this.path + '/finish',
          { snapshot: this.game.snapshot, ...this.pending },
          this.owner,
          true,
          6000,
          signal,
        )
        if (signal.aborted || !sheet.open) return
        this.pending = undefined
        button('board-career').disabled = false
        const titles = milestones.filter((m) => saved.unlocked?.includes(m.id)).map((m) => m.title)
        if (titles.length) {
          get('board-earned').textContent = msg('解锁 · ') + titles.join('、')
          get('board-earned').hidden = false
        }
      }
      const data = await api<ChallengeBoard>(
        this.path + '?snapshot=' + this.game.snapshot,
        undefined,
        this.owner,
        false,
        6000,
        signal,
      )
      if (signal.aborted || !sheet.open) return
      const own = data.entries.findIndex((e) => e.mine)
      best.textContent =
        data.best === null
          ? msg('我的最佳  —')
          : (own >= 0 ? msg('第 ') + (own + 1) + msg(' 名') : msg('20 名外')) +
            ' · ' +
            data.best +
            msg(' 分')
      list.replaceChildren()
      for (const [index, entry] of data.entries.entries()) {
        const row = document.createElement('li')
        const rank = document.createElement('b'),
          name = document.createElement('span'),
          points = document.createElement('strong')
        rank.textContent = String(index + 1).padStart(2, '0')
        name.textContent = entry.name + (entry.mine ? msg(' · 我') : '')
        points.textContent = String(entry.score)
        if (entry.mine) row.className = 'mine'
        row.append(rank, name, points)
        list.append(row)
      }
      this.prompt(
        data.entries.length
          ? ''
          : this.owner
            ? msg('榜首空缺，来拿下第一个名次！')
            : msg('暂无成绩，登录后可争夺榜首'),
      )
      action.textContent = this.owner
        ? result.hidden
          ? msg('开始挑战')
          : msg('再次挑战')
        : result.hidden
          ? msg('游客练习')
          : msg('再练一次')
      action.disabled = false
    } catch (e) {
      if (!signal.aborted && sheet.open) this.fail(e, () => void this.load())
    }
  }

  private async begin() {
    const signal = this.busy(msg('准备中…'))
    try {
      const run = this.owner
        ? await api<ChallengeAttempt>(
            this.path + '/start',
            { snapshot: this.game.snapshot },
            this.owner,
            false,
            6000,
            signal,
          )
        : undefined
      if (signal.aborted || !sheet.open) return
      if (document.hidden) throw Error(msg('已暂停，请重新开始挑战'))
      this.attempt = run?.attempt
      this.playing = true
      sheet.close()
      this.sync()
      if (!this.start(this.game.challenge!.durationMs)) {
        this.playing = false
        this.show(this.game, this.owner)
      }
    } catch (e) {
      if (!signal.aborted && sheet.open) this.fail(e, () => void this.begin())
    }
  }

  clock(ms: number) {
    get('mode').textContent = (this.owner ? msg('挑战 ') : msg('练习 ')) + Math.ceil(ms / 1000) + 's'
  }
  tick(score: number, remaining: number) {
    if (!this.playing) return
    if (remaining > 0) {
      this.clock(remaining)
      return
    }
    const round = { attempt: this.attempt, score }
    if (round.attempt) this.pending = round
    this.leave()
    this.show(this.game, this.owner, round)
  }
}
