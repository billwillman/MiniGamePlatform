import { msg, say, cohortNote, returnSummary } from '@mini/web-shared'
import type { ReturnCohort } from '@mini/contracts'
import type { CreatorState, CreatorRequest, Analysis } from '@mini/contracts'
import { api } from './api'
import { button, el, notify } from './ui'
const names: Record<CreatorState, string> = {
  pending: msg('待审'),
  active: msg('已开通'),
  suspended: msg('已冻结'),
  rejected: msg('已拒绝'),
}
let filter: CreatorState = 'pending',
  offset = 0
export function resetCreatorQueue() {
  filter = 'pending'
  offset = 0
}
export async function creators(refresh: () => void) {
  const data = await api<{ items: CreatorRequest[]; more: boolean }>(
    '/operations/creators?status=' + filter + '&offset=' + offset,
  )
  const root = el('div', 'review-list'),
    tabs = el('div', 'approval-actions')
  root.append(tabs)
  for (const status of Object.keys(names) as CreatorState[]) {
    const btn = button(
      names[status],
      () => {
        filter = status
        offset = 0
        refresh()
      },
      'manage',
    )
    btn.setAttribute('aria-pressed', String(status === filter))
    tabs.append(btn)
  }
  for (const item of data.items) {
    const row = el('article', 'panel'),
      actions = el('div', 'approval-actions')
    row.append(
      el('strong', '', item.name),
      el('small', 'muted', item.id),
      el('p', '', item.reason),
      actions,
    )
    const change = (label: string, status: CreatorState) => {
      const btn = button(
        label,
        async () => {
          btn.disabled = true
          try {
            await api('/operations/creators/' + item.id, { revision: item.revision, status })
            notify(msg('已更新创作者状态'))
          } catch (e) {
            notify((e as Error).message)
          }
          refresh()
        },
        'manage',
      )
      actions.append(btn)
    }
    if (filter === 'pending') {
      change(msg('批准'), 'active')
      change(msg('拒绝'), 'rejected')
    }
    if (filter === 'active') change(msg('冻结创作权限'), 'suspended')
    if (filter === 'suspended') change(msg('恢复创作权限'), 'active')
    root.append(row)
  }
  if (!data.items.length) root.append(el('p', 'empty', msg('暂无记录')))
  if (offset)
    root.append(
      button(
        msg('上一页'),
        () => {
          offset -= 30
          refresh()
        },
        'manage',
      ),
    )
  if (data.more)
    root.append(
      button(
        msg('下一页'),
        () => {
          offset += 30
          refresh()
        },
        'manage',
      ),
    )
  return root
}
export async function quality() {
  const data = await api<Analysis>('/operations/analysis')
  const result = el('div'),
    grid = el('div', 'stat-grid')
  result.append(
    el(
      'p',
      'muted',
      msg('按最近 7 个 UTC 自然日开局量 · 最多 500 款 · ') +
        new Date(data.at).toLocaleTimeString('zh-CN'),
    ),
    el(
      'p',
      'muted',
      msg(
        '质量分综合完成、点赞、收藏、加载失败与不感兴趣。除两周开局数外，均按累计计数，开局可多于曝光。',
      ),
    ),
    grid,
  )
  const extra =
    import.meta.env.VITE_P50 === '1'
      ? await (await import('./creator-lab')).insights(result).catch(() => null)
      : null
  if (extra) result.append(grid)
  for (const row of data.games) {
    const card = el('article', 'panel stat-card')
    card.append(
      el('strong', '', row.title),
      el('p', 'health-ok', msg('质量 ') + row.quality + ' / 100'),
      el('p', '', msg('近 7 日 ') + row.week + msg(' 局 · 前 7 日 ') + row.previous + msg(' 局')),
      el(
        'p',
        'muted',
        msg('曝光 ') + row.views + msg(' · 开局 ') + row.plays + msg(' · 完成 ') + row.finishes,
      ),
      el(
        'p',
        'muted',
        msg('局均 ') +
          (row.plays ? Math.round(row.millis / 1000 / row.plays) : 0) +
          msg(' 秒 · 不感兴趣 ') +
          row.muted +
          msg(' · 加载错误 ') +
          row.errors,
      ),
    )
    if (import.meta.env.VITE_P39 === '1') {
      const panel = el('div')
      const load = button(
        say('查看回访与关卡流失', 'View retention'),
        async () => {
          load.disabled = true
          try {
            const { cohorts } = await api<{ cohorts: ReturnCohort[] }>(
              '/operations/social/retention?game=' + encodeURIComponent(row.id),
            )
            panel.replaceChildren(
              el('p', 'muted', cohorts.length ? cohortNote : say('暂无登录玩家样本', 'No accounts yet')),
            )
            for (const c of cohorts)
              panel.append(el('p', '', (c.level || say('全版', 'Overall')) + ' · ' + returnSummary(c)))
            load.remove()
          } catch (e) {
            notify((e as Error).message)
            load.disabled = false
          }
        },
        'manage',
      )
      card.append(load, panel)
    }
    extra?.(card, row.id)
    grid.append(card)
  }
  return result
}
