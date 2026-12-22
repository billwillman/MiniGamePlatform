import { say } from '@mini/web-shared'
import { moderateWishes } from './wishes'
import { msg } from '@mini/web-shared'
import { creators, quality } from './accounts'
import { openSocialReports } from './social'
import type { Overview, GameStats, InstanceStatus } from '@mini/contracts'
import { api, unlocked, operationsAvailable, monitored } from './api'
import { $, el, button, notify } from './ui'
import './operations.css'
const view = $('#metrics')
let active = false,
  request = 0,
  tab = 'stats'
const total = (rows: GameStats[], key: 'views' | 'plays' | 'millis' | 'finishes') =>
  rows.reduce((n, row) => n + row[key], 0)
const duration = (n: number) =>
  n < 60000 ? Math.floor(n / 1000) + msg(' 秒') : (n / 60000).toFixed(1) + msg(' 分钟')
function action(label: string, path: string, payload: { on: boolean } | { hidden: boolean }) {
  const btn = button(
    label,
    async () => {
      btn.disabled = true
      try {
        await api('/operations/' + path, payload)
        await refresh()
      } catch (e) {
        notify((e as Error).message)
        btn.disabled = false
      }
    },
    'manage',
  )
  return btn
}
function stats(data: Overview) {
  const cards = el('div', 'kpis')
  const items = [
    [msg('注册玩家'), data.accounts],
    [msg('有效曝光'), total(data.games, 'views')],
    [msg('真人接管'), total(data.games, 'plays')],
    [msg('游玩时长'), duration(total(data.games, 'millis'))],
  ]
  for (const [title, value] of items) {
    const box = el('div', 'panel')
    box.append(el('span', 'muted', String(title)), el('strong', '', String(value)))
    cards.append(box)
  }
  view.append(
    cards,
    el('h3', '', msg('在架游戏')),
    el('p', 'muted', msg('累计统计 · 预览不计入数据，演示不计入游玩和完局。')),
  )
  const grid = el('div', 'stat-grid')
  for (const g of data.games) {
    const card = el('article', 'panel stat-card')
    const head = el('div', 'stat-heading')
    const intro = el('div')
    intro.append(el('h3', '', g.title), el('code', '', g.id))
    const pin = action(g.pinned ? msg('取消置顶') : msg('推荐置顶'), 'pins/' + g.id, { on: !g.pinned })
    pin.setAttribute('aria-pressed', String(g.pinned))
    head.append(intro, pin)
    const fields = el('div', 'readouts')
    for (const [title, value] of [
      [msg('曝光'), g.views],
      [msg('划走'), g.swipes],
      [msg('接管'), g.plays],
      [msg('完局'), g.finishes],
      [msg('游玩时长'), duration(g.millis)],
      [msg('点赞'), g.likes],
      [msg('收藏'), g.favorites],
      [msg('加载失败'), g.errors],
    ]) {
      const item = el('div')
      item.append(el('small', '', String(title)), el('strong', '', String(value)))
      fields.append(item)
    }
    card.append(head, fields)
    grid.append(card)
  }
  view.append(grid)
}
function reviews(data: Overview) {
  view.append(
    el('h3', '', msg('评论审核')),
    el('p', 'muted', msg('被举报的评论优先显示。隐藏后，玩家下次读取评论列表时生效。')),
  )
  const list = el('div', 'review-list panel')
  if (!data.comments.length) list.append(el('p', 'empty', msg('还没有评论')))
  for (const r of data.comments) {
    const row = el('article')
    const content = el('div')
    const game = data.games.find((g) => g.id === r.game)?.title ?? r.game
    content.append(
      el('small', '', game + ' · ' + r.author + ' · ' + new Date(r.created).toLocaleString('zh-CN')),
      el('p', '', r.body),
    )
    const flag = el(
      'span',
      r.hidden ? 'muted' : r.reports ? 'flag' : 'muted',
      r.hidden ? msg('已隐藏') : r.reports ? r.reports + msg(' 人举报') : msg('正常'),
    )
    row.append(
      content,
      flag,
      action(r.hidden ? msg('恢复显示') : msg('隐藏评论'), 'comments/' + r.id, { hidden: !r.hidden }),
    )
    list.append(row)
  }
  view.append(list)
}
function health(data: InstanceStatus) {
  const panel = el('section', 'panel service-health')
  panel.append(
    el('h3', '', msg('服务状态 · ') + data.instance),
    el('p', 'muted', msg('本次响应实例 · 进程启动后累计')),
  )
  const readings = el('div', 'readouts')
  for (const [label, value] of [
    [msg('请求总数'), data.total],
    [msg('峰值 / 上限'), data.peak + ' / ' + data.limit],
    [msg('连接池占用'), data.pool.used + ' / ' + data.pool.max],
    [msg('等待连接'), data.pool.waiting],
    [msg('慢请求'), data.slow],
    [msg('服务错误'), data.failures],
    [msg('限流或繁忙'), data.rejected],
  ]) {
    const tile = el('div')
    tile.append(el('small', 'muted', String(label)), el('strong', '', String(value)))
    readings.append(tile)
  }
  const alert = data.lastAlert
  panel.append(
    readings,
    el(
      'p',
      alert ? 'flag' : 'health-ok',
      alert
        ? msg('最近告警 · ') + alert.reason + ' · ' + new Date(alert.at).toLocaleTimeString('zh-CN')
        : msg('暂无告警'),
    ),
  )
  view.append(panel)
}
async function refresh() {
  const stamp = ++request
  try {
    if (tab === 'creators' || tab === 'quality' || tab === 'wishes') {
      const content =
        tab === 'wishes'
          ? await moderateWishes(refresh)
          : tab === 'creators'
            ? await creators(refresh)
            : await quality()
      if (stamp === request && unlocked() && active) view.replaceChildren(content)
      return
    }
    const data = await api<Overview>('/operations/overview')
    if (stamp !== request || !unlocked() || !active) return
    view.replaceChildren()
    if (tab === 'stats') {
      if (monitored) {
        const status = await api<InstanceStatus>('/status').catch(() => null)
        if (stamp !== request || !unlocked() || !active) return
        if (status) health(status)
        else view.append(el('p', 'flag', msg('服务状态读取失败，请刷新重试')))
      }
      stats(data)
    } else reviews(data)
  } catch (e) {
    if (stamp === request) view.replaceChildren(el('p', 'empty', (e as Error).message))
  }
}
export function showOperations(next = 'publish') {
  active = unlocked() && next !== 'publish'
  request++
  tab = next
  $('#admin-nav').hidden = !unlocked() || !operationsAvailable
  for (const btn of document.querySelectorAll<HTMLElement>('[data-view]'))
    btn.setAttribute('aria-pressed', String(btn.dataset.view === tab))
  $('.heading').hidden = $('.layout').hidden = active
  $('#operations').hidden = !active
  view.replaceChildren()
  if (active) {
    $('#error').hidden = true
    void refresh()
  }
}
if (import.meta.env.VITE_PHASE === 'p20' || import.meta.env.VITE_PHASE === 'p18') {
  const nav = $('#admin-nav')
  for (const [key, label] of [
    ['creators', msg('创作者')],
    ['quality', msg('作品分析')],
  ]) {
    const btn = el('button', '', label)
    btn.dataset.view = key
    nav.append(btn)
  }
  if (import.meta.env.VITE_PHASE === 'p20') {
    const entry = el('button', '', say('许愿审核', 'Wishes'))
    entry.dataset.view = 'wishes'
    nav.querySelector('[data-view=review]')?.after(entry)
  }
  nav.append(button(msg('社交举报'), () => openSocialReports()))
}
for (const b of document.querySelectorAll<HTMLElement>('[data-view]'))
  b.onclick = () => showOperations(b.dataset.view)
$('#refresh-stats').onclick = () => refresh()
