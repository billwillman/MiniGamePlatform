import { requestId as newRequestId } from '@mini/web-shared'
import { isId, type Identity, type GameManifest } from '@mini/contracts'
import { say } from '@mini/web-shared'
import { api } from './player-api'
import { node, button, notify } from './community-ui'
import { reportWork, shareWork, workPath } from './work-actions'
import { saveAuthorized } from '../cache/authorized'

type Work = GameManifest & { snapshot: string }
type Thread = {
  author: string
  name: string
  followed: boolean
  opens: number
  likes: number
  liked: boolean
  next: string | null
  comments: { id: string; name: string; body: string }[]
}
const historyKey = (actor: string) => 'fp-community-' + (actor || 'guest')
export function historyRows(actor: string): { id: string; title: string }[] {
  try {
    const data = JSON.parse(localStorage.getItem(historyKey(actor)) || '[]')
    return data.filter((v: Work) => isId(v?.id) && typeof v.title === 'string').slice(0, 20)
  } catch {
    return []
  }
}
export function clearHistory(actor: string) {
  localStorage.removeItem(historyKey(actor))
}
export function workSocial(work: Work, root: string) {
  const host = node('footer', 'work-social')
  const actions = node('div', 'work-links')
  const content = node('div')
  const signIn = () => location.assign('/?signin=' + encodeURIComponent(work.id))
  actions.append(button(say('分享 · 二维码', 'Share · QR'), () => shareWork(work, true)))
  if (work.offline === 'allow' && !work.multiplayer) {
    actions.append(
      button(say('保存离线', 'Save offline'), async () => {
        await saveAuthorized(work, root, 'community')
        notify(say('已保存，可从发现页离线游戏打开', 'Saved to offline games'))
      }),
    )
  } else actions.append(node('small', '', say('需联网游玩', 'Online only')))
  if (document.referrer.startsWith(location.origin + '/'))
    actions.append(button(say('返回来源', 'Back'), () => history.back()))
  host.append(actions, content)
  document.querySelector('main')!.append(host)
  const url = workPath(work)
  let actor = '',
    draft = '',
    token = '',
    lastBody = ''
  const account = api<Identity>('/me').then((r) => (actor = r.player?.id || ''))
  async function refresh() {
    try {
      await account
      const data = await api<Thread>(url, undefined, actor)
      const tools = node('div', 'work-links')
      const comments = node('div')
      if (data.author) {
        tools.append(
          button('@' + data.name, () => location.assign('/?author=' + encodeURIComponent(data.author))),
        )
        if (actor && actor !== data.author)
          tools.append(
            button(data.followed ? say('已关注', 'Following') : say('关注', 'Follow'), async () => {
              await api(
                '/social/players/' + encodeURIComponent(data.author) + '/follow',
                { on: !data.followed },
                actor,
              )
              await refresh()
            }),
          )
      }
      const like = button((data.liked ? '♥ ' : '♡ ') + data.likes, async () => {
        if (!actor) return signIn()
        await api(url, { kind: 'like', on: !data.liked }, actor)
        await refresh()
      })
      like.setAttribute('aria-label', say('点赞', 'Like'))
      like.setAttribute('aria-pressed', String(data.liked))
      tools.append(
        like,
        button(say('举报作品', 'Report game'), () => (actor ? reportWork(work, actor, true) : signIn())),
      )
      content.replaceChildren(tools)
      const editor = node('textarea')
      editor.rows = 2
      editor.maxLength = 400
      editor.placeholder = say('说说这版的游玩体验…', 'How did this version play?')
      editor.value = draft
      editor.oninput = () => {
        draft = editor.value
      }
      if (actor)
        content.append(
          editor,
          button(
            say('发布评论', 'Post comment'),
            async () => {
              if (!draft.trim()) return editor.focus()
              if (draft !== lastBody) {
                token = newRequestId()
                lastBody = draft
              }
              editor.disabled = true
              try {
                await api(url, { kind: 'comment', body: draft, nonce: token }, actor)
                draft = lastBody = ''
                await refresh()
              } finally {
                editor.disabled = false
              }
            },
            'primary',
          ),
        )
      else content.append(button(say('登录后参与互动', 'Sign in to comment'), signIn))
      content.append(comments)
      function append(page: Thread) {
        for (const c of page.comments) {
          const row = node('article')
          row.append(node('p', '', c.name + ' · ' + c.body))
          if (actor) row.append(button(say('举报', 'Report'), () => reportWork(work, actor, true, c.id)))
          comments.append(row)
        }
        if (page.next) {
          const more = button(say('加载更多', 'More'), async () => {
            const result = await api<Thread>(url + '?before=' + page.next, undefined, actor)
            more.remove()
            append(result)
          })
          comments.append(more)
        }
      }
      append(data)
    } catch (e) {
      content.replaceChildren(
        button((e as Error).message + say(' · 刷新', ' · Retry'), () => location.reload()),
      )
    }
  }
  void refresh()
  return () => {
    const nonce = newRequestId()
    if (nonce) void api(url, { kind: 'open', nonce }, undefined, true).catch(() => {})
    void account
      .then(() => {
        const rest = historyRows(actor).filter((v) => v.id !== work.id)
        localStorage.setItem(
          historyKey(actor),
          JSON.stringify([{ id: work.id, title: work.title }, ...rest.slice(0, 19)]),
        )
      })
      .catch(() => {})
  }
}
