import { api } from './api'
import { actions, body, button, close, el, open, submit } from './ui'
type Report = {
  id: string
  game: string
  number: number
  channel: string
  reason: string
  body?: string
}
type Sample = {
  device: string
  kind: string
  samples: number
  success: number
  returning: number
  p95: number | null
}
function reports() {
  let mounted = true
  open('作品举报', () => {
    mounted = false
  })
  actions.append(button('关闭', close, 'primary'))
  async function refresh() {
    const data = await api<Report[]>('/operations/social/works')
    if (!mounted) return
    const list = el('div', 'review-list panel')
    body.replaceChildren(
      el('p', 'muted', '如需撤版，请先在作品管理中核对版本并执行，再标记已处理。'),
      list,
    )
    if (!data.length) list.append(el('p', 'empty', '暂无待处理举报'))
    for (const item of data) {
      const row = el('article'),
        content = el('div')
      content.append(
        el(
          'h3',
          '',
          item.game + ' · v' + item.number + ' · ' + (item.channel === 'recommended' ? '推荐' : '社区'),
        ),
        el('p', '', item.body || '作品本身'),
        el('p', 'flag', '举报原因 · ' + item.reason),
      )
      const decide = (decision: string) =>
        submit(async () => {
          await api('/operations/social/works', { id: item.id, decision })
          await refresh()
        })
      row.append(
        content,
        button('忽略', () => decide('dismiss'), 'manage'),
        button(
          item.body ? '隐藏评论' : '标记已处理',
          () => decide(item.body ? 'hide' : 'processed'),
          'manage',
        ),
      )
      list.append(row)
    }
  }
  void submit(refresh)
}
function experience() {
  let mounted = true
  open('设备体验 · 最近 24 小时', () => {
    mounted = false
  })
  actions.append(button('关闭', close, 'primary'))
  void submit(async () => {
    const rows = await api<Sample[]>('/operations/social/experience')
    if (!mounted) return
    body.append(
      el('p', 'muted', '成功代表试玩画面就绪。回访指该浏览器此前在其他日期访问过。按事件计数。'),
    )
    if (!rows.length) body.append(el('p', 'empty', '暂无体验样本'))
    for (const s of rows)
      body.append(
        el(
          'h3',
          '',
          (s.device === 'mobile' ? '触屏' : '桌面') +
            ' · ' +
            (s.kind === 'first' ? '首款' : s.kind === 'switch' ? '切换' : '社区') +
            ' · ' +
            s.samples +
            ' 次',
        ),
        el(
          'p',
          'muted',
          '成功 ' +
            s.success +
            '% · P95 ' +
            (s.p95 === null ? '—' : s.p95 + ' ms') +
            ' · 回访 ' +
            s.returning +
            '%',
        ),
      )
  })
}
if (import.meta.env.VITE_NEXT === '1')
  document
    .querySelector('#admin-nav')
    ?.append(button('作品举报', reports), button('设备体验', experience))
