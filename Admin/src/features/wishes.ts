import { say, locale } from '@mini/web-shared'
import {
  wishActions,
  type WishAction,
  type WishPage,
  type WishView,
  type WishState,
} from '@mini/contracts'
import { api } from './api'
import { button, el, notify } from './ui'
import './wishes.css'
let filter: WishView = 'review'
let previous: string[] = []
const labels: Record<WishAction, string> = {
  published: say('公开', 'Publish'),
  planned: say('采纳', 'Plan'),
  delivered: say('标记已实现', 'Deliver'),
  rejected: say('拒绝', 'Reject'),
  hidden: say('隐藏', 'Hide'),
  dismiss: say('忽略举报', 'Dismiss report'),
}
const states: Record<WishState, string> = {
  pending: say('待审核', 'Pending'),
  published: say('公开', 'Public'),
  planned: say('已采纳', 'Planned'),
  delivered: say('已实现', 'Delivered'),
  hidden: say('已隐藏', 'Hidden'),
  rejected: say('已拒绝', 'Rejected'),
}
export async function moderateWishes(refresh: () => void) {
  const root = el('div', 'wish-admin')
  const tabs = el('div', 'approval-actions')
  for (const [key, title] of [
    ['review', say('待审核', 'Pending')],
    ['public', say('已公开', 'Public')],
    ['reports', say('举报', 'Reports')],
    ['archive', say('已处理', 'Closed')],
  ] as const) {
    const tab = button(
      title,
      () => {
        filter = key
        previous = []
        refresh()
      },
      'manage',
    )
    tab.dataset.queue = key
    tab.setAttribute('aria-pressed', String(key === filter))
    tabs.append(tab)
  }
  root.append(tabs)
  const page = await api<WishPage>(
    '/operations/wishes?view=' + filter + (previous.length ? '&cursor=' + previous.at(-1) : ''),
  )
  if (!page.items.length) root.append(el('p', 'empty', say('暂无记录', 'No wishes here')))
  for (const w of page.items) {
    const row = el('article', 'panel')
    row.dataset.id = w.id
    row.append(
      el(
        'small',
        'muted',
        states[w.state] +
          ' · ' +
          w.author +
          ' · ' +
          new Date(w.created).toLocaleString(locale) +
          ' · ' +
          w.votes +
          say(' 票', ' votes'),
      ),
      el('h3', '', w.title),
      el('p', '', w.detail),
    )
    if (w.feedback) row.append(el('p', 'muted', say('反馈 · ', 'Reply · ') + w.feedback))
    if (w.complaint) row.append(el('p', 'flag', say('举报原因 · ', 'Report · ') + w.complaint.reason))
    const actions = filter === 'reports' ? (['dismiss', 'hidden'] as WishAction[]) : wishActions[w.state]
    if (actions.length) {
      const box = el('textarea'),
        controls = el('div', 'approval-actions')
      box.maxLength = 240
      box.rows = 2
      box.placeholder = say(
        '反馈 2–240 字。公开时可留空，忽略举报时仅内部可见。',
        'Reply · 2–240 characters. Optional for publish. Dismissals stay internal.',
      )
      box.setAttribute('aria-label', say('审核反馈', 'Review note'))
      row.append(box, controls)
      for (const action of actions) {
        const btn = button(
          labels[action],
          async () => {
            if (action !== 'published' && box.value.trim().length < 2) {
              box.focus()
              notify(say('请填写审核反馈', 'Enter a review note'))
              return
            }
            controls.inert = true
            try {
              await api('/operations/wishes/' + w.id, {
                action,
                revision: w.revision,
                feedback: box.value,
                complaint: w.complaint?.id,
              })
              if (root.isConnected) {
                notify(say('已处理', 'Updated'))
                refresh()
              }
            } catch (e) {
              notify((e as Error).message)
            } finally {
              controls.inert = false
            }
          },
          'manage',
        )
        btn.dataset.action = action
        controls.append(btn)
      }
    }
    root.append(row)
  }
  const pages = el('div', 'approval-actions')
  if (previous.length)
    pages.append(
      button(
        say('上一页', 'Previous'),
        () => {
          previous.pop()
          refresh()
        },
        'manage',
      ),
    )
  if (page.cursor)
    pages.append(
      button(
        say('下一页', 'Next'),
        () => {
          previous.push(page.cursor!)
          refresh()
        },
        'manage',
      ),
    )
  root.append(pages)
  return root
}
