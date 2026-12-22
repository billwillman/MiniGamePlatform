import { msg, say } from '@mini/web-shared'
import type { PlatformResult } from '@mini/contracts'
import type { Game } from '../feed/catalog'
import './platform.css'

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
type Read = (
  board?: string,
  signal?: AbortSignal,
  rivals?: boolean,
  period?: string,
  following?: boolean,
) => Promise<PlatformResult>
let dismiss: (() => void) | undefined

// The outer guide or challenge sheet keeps the game paused throughout.
export function attachPlatformPanel(game: Game, actor: () => string, read: Read) {
  dismiss?.()
  const rules = game.sdk
  if (
    !game.snapshot ||
    !rules ||
    (!rules.boards.length && !rules.levels.length && !rules.achievements.length)
  )
    return
  const sheet = node('dialog')
  sheet.id = 'platform-details'
  sheet.setAttribute('aria-labelledby', 'platform-heading')
  const header = node('div'),
    close = node('button', msg('关闭')),
    heading = node('h2', game.title)
  header.className = 'dialog-head'
  heading.id = 'platform-heading'
  close.setAttribute('aria-label', msg('关闭本作榜单与成就'))
  close.onclick = () => sheet.close()
  header.append(heading, close)
  const body = node('div'),
    choices = node('select'),
    info = node('div')
  choices.setAttribute('aria-label', msg('选择榜单或成就'))
  choices.append(new Option(msg('成就与关卡'), ''))
  for (const board of rules.boards)
    choices.append(
      new Option(
        board.title + ' · ' + (board.order === 'asc' ? msg('越低越好') : msg('越高越好')),
        board.id,
      ),
    )
  info.setAttribute('aria-live', 'polite')
  body.className = 'platform-scroll'
  const filters = node('div'),
    period = node('select'),
    audience = node('select')
  filters.className = 'board-filters'
  period.setAttribute('aria-label', say('榜单周期', 'Period'))
  audience.setAttribute('aria-label', say('查看范围', 'Audience'))
  period.append(
    new Option(say('总榜', 'All time'), 'all'),
    new Option(say('日榜', 'Today'), 'day'),
    new Option(say('周榜', 'This week'), 'week'),
    new Option(say('月榜', 'This month'), 'month'),
  )
  audience.append(
    new Option(say('全部玩家', 'Everyone'), 'all'),
    new Option(say('关注榜', 'Following'), 'following'),
  )
  filters.append(period, audience)
  body.append(choices, filters, info)
  sheet.append(header, body)
  document.body.append(sheet)
  let active: AbortController | undefined
  async function load() {
    active?.abort()
    active = new AbortController()
    const signal = active.signal
    info.replaceChildren(node('p', msg('读取中…')))
    const owner = actor()
    try {
      filters.hidden = !choices.value || import.meta.env.VITE_P50 !== '1'
      audience.disabled = !owner
      if (!owner) audience.value = 'all'
      const data = await read(
        choices.value || undefined,
        signal,
        false,
        period.value,
        audience.value === 'following',
      )
      if (signal.aborted || !sheet.open || owner !== actor()) return
      info.replaceChildren()
      if (!owner) info.append(node('p', msg('登录后，普通游玩的成绩和关卡记录会同步到这里。')))
      if (data.kind === 'board') {
        if (owner) info.append(node('h3', msg('个人最佳　') + (data.best ?? '—')))
        if (!data.entries.length) info.append(node('p', msg('暂无成绩')))
        const list = node('ol')
        data.entries.forEach((e, i) => {
          const row = node('li')
          row.append(
            node('b', String(i + 1)),
            node('span', e.name + (e.mine ? msg(' · 我') : '')),
            node('strong', String(e.score)),
          )
          if (e.mine) row.className = 'earned'
          list.append(row)
        })
        info.append(list)
      }
      if (data.kind === 'progress') {
        if (rules?.achievements.length) {
          info.append(
            node(
              'h3',
              owner
                ? msg('已解锁 ') + data.unlocked.length + ' / ' + rules.achievements.length
                : msg('成就目标'),
            ),
          )
          for (const award of rules.achievements) {
            const board = 'board' in award ? rules.boards.find((b) => b.id === award.board) : undefined
            const condition =
              'level' in award
                ? rules.levels.find((l) => l.id === award.level)?.title +
                  ' · ' +
                  (award.kind === 'clears' ? say('通过', 'Clears') : say('尝试', 'Attempts')) +
                  ' ≥ '
                : board
                  ? board.title + (board.order === 'asc' ? ' ≤ ' : ' ≥ ')
                  : say('进度 ', 'Progress ') +
                    (data.totals?.find((t) => t.award === award.id)?.total ?? 0) +
                    ' / '
            const earned = data.unlocked.includes(award.id)
            const row = node('section')
            row.append(
              node('strong', award.title + (earned ? msg(' · 已解锁') : '')),
              node('p', condition + award.threshold),
            )
            if (earned) row.className = 'earned'
            info.append(row)
          }
        }
        if (data.levels.length) info.append(node('h3', msg('关卡统计')))
        for (const stats of data.levels) {
          const row = node('section')
          row.append(
            node('strong', rules?.levels.find((l) => l.id === stats.level)?.title ?? stats.level),
          )
          if (owner)
            row.append(
              node(
                'p',
                msg('我的通关 ') +
                  stats.clears +
                  ' / ' +
                  stats.attempts +
                  (stats.bestMs === null
                    ? ''
                    : msg(' · 最快 ') + (stats.bestMs / 1000).toFixed(2) + msg(' 秒')),
              ),
            )
          row.append(node('p', msg('全服通关 ') + stats.totalClears + ' / ' + stats.totalAttempts))
          info.append(row)
        }
        if (!rules?.achievements.length && !data.levels.length)
          info.append(node('p', msg('从上方选择排行榜。')))
      }
    } catch (e) {
      if (signal.aborted || !sheet.open) return
      const retry = node('button', msg('重新加载'))
      retry.onclick = () => void load()
      info.replaceChildren(node('p', (e as Error).message), retry)
    }
  }
  sheet.onclose = () => active?.abort()
  period.onchange = audience.onchange = choices.onchange = () => void load()
  const triggers: HTMLButtonElement[] = []
  const targets =
    import.meta.env.VITE_P50 === '1'
      ? '#guide-heading, #board-rule, #library-title'
      : '#guide-heading, #board-rule'
  for (const parent of document.querySelectorAll(targets)) {
    const button = node('button', msg('本作榜单与成就 ›'))
    if (parent.id === 'library-title') button.textContent = say('本作榜单', 'Rankings')
    button.className = 'platform-entry'
    button.setAttribute('aria-haspopup', 'dialog')
    button.onclick = () => {
      if (sheet.open) return
      period.value = audience.value = 'all'
      choices.value = ''
      sheet.showModal()
      body.scrollTop = 0
      void load()
    }
    if (parent.id === 'guide-heading') parent.closest('dialog')?.append(button)
    else parent.after(button)
    triggers.push(button)
  }
  dismiss = () => {
    active?.abort()
    sheet.close()
    sheet.remove()
    for (const button of triggers) button.remove()
    dismiss = undefined
  }
}
