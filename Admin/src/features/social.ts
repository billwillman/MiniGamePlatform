import { msg } from '@mini/web-shared'
import type { SocialReport } from '@mini/contracts'
import { api } from './api'
import { actions, body, button, close, el, open, submit, feedback } from './ui'

const reports = '/operations/social/reports'
export function openSocialReports() {
  let restricted = false,
    active = true
  open(msg('玩家举报'), () => {
    active = false
  })
  const toggle = button(msg('已限制玩家'), () => {
    restricted = !restricted
    void submit(refresh)
  })
  actions.append(toggle, button(msg('关闭'), close, 'primary'))
  async function refresh(after?: string) {
    const params = new URLSearchParams()
    if (restricted) params.set('hidden', '1')
    if (after) params.set('after', after)
    const data = await api<SocialReport[]>(reports + '?' + params)
    if (!active) return
    toggle.textContent = restricted ? msg('待处理举报') : msg('已限制玩家')
    const list = el('div', 'review-list panel')
    body.replaceChildren(
      el(
        'p',
        'muted',
        restricted
          ? msg('恢复后，玩家的公开主页与评论会重新显示。')
          : msg('限制后，将隐藏玩家的社交主页和评论，并暂停关注与发言。'),
      ),
      list,
    )
    if (!data.length)
      list.append(el('p', 'empty', restricted ? msg('暂无受限玩家') : msg('暂无待处理举报')))
    for (const item of data) {
      const row = el('article')
      const content = el('div')
      content.append(
        el('h3', '', item.name),
        el('small', 'muted', new Date(item.created).toLocaleString('zh-CN')),
        el('p', '', item.bio || msg('未填写简介')),
        el('p', 'flag', msg('举报原因 · ') + item.reason),
      )
      const decide = (hidden: boolean) =>
        submit(async () => {
          await api(reports + '/' + item.id, { hidden, restore: restricted })
          await refresh()
          feedback.textContent = hidden
            ? msg('已限制该玩家的社交功能')
            : restricted
              ? msg('已恢复该玩家的社交功能')
              : msg('已忽略该举报')
        })
      row.append(content)
      if (!restricted) row.append(button(msg('忽略'), () => decide(false), 'manage'))
      row.append(button(restricted ? msg('恢复') : msg('限制社交'), () => decide(!restricted), 'manage'))
      list.append(row)
    }
    if (data.length === 50)
      body.append(button(msg('下一页'), () => submit(() => refresh(data[data.length - 1].id)), 'manage'))
    if (after) body.append(button(msg('返回首页'), () => submit(refresh), 'manage'))
  }
  void submit(refresh)
}
