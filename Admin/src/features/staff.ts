import { api } from './api'
import { actions, body, button, close, el, open, submit } from './ui'

function audit() {
  let live = true
  open('岗位与操作记录', () => {
    live = false
  })
  actions.append(button('关闭', close))
  void submit(async () => {
    const staff = await api<{ id: string; role: string }>('/staff')
    if (!live) return
    body.append(el('h3', '', staff.id + ' · ' + staff.role))
    if (staff.role !== 'operator') {
      body.append(el('p', 'muted', '仅主管可查看跨岗位操作记录。'))
      return
    }
    const data = await api<{
      items: { actor: string; path: string; status: number; created: string }[]
    }>('/audit')
    if (!live) return
    for (const item of data.items) {
      const p = el(
        'p',
        'muted',
        new Date(item.created).toLocaleString() +
          ' · ' +
          item.actor +
          ' · ' +
          item.status +
          ' · ' +
          item.path,
      )
      p.style.overflowWrap = 'anywhere'
      body.append(p)
    }
    if (!data.items.length) body.append(el('p', 'muted', '暂无操作'))
  })
}
function discussion() {
  let live = true
  open('愿望讨论 · 最近 50 条', () => {
    live = false
  })
  actions.append(button('关闭', close))
  void submit(async () => {
    const url = '/operations/wishes/discussion'
    const data = await api<{ items: { id: string; title: string; body: string }[] }>(url)
    if (!live) return
    if (!data.items.length) body.append(el('p', 'muted', '暂无讨论'))
    for (const c of data.items) {
      const row = el('article', 'review-log')
      row.style.overflowWrap = 'anywhere'
      row.append(
        el('strong', '', c.title),
        el('p', '', c.body),
        button('隐藏回复', () =>
          submit(async () => {
            await api(url + '/' + c.id, {})
            row.remove()
          }),
        ),
      )
      body.append(row)
    }
  })
}
if (import.meta.env.VITE_NEXT === '1')
  document.querySelector('#admin-nav')?.append(button('愿望讨论', discussion), button('岗位审计', audit))
