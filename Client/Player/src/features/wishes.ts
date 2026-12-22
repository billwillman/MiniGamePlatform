import { requestId as newRequestId } from '@mini/web-shared'
import type { Wish, WishPage, WishState, WishView } from '@mini/contracts'
import { locale, say } from '@mini/web-shared'
import { button, node, notify, symbol } from './community-ui'
import { api } from './player-api'
import './wishes.css'

const spark = 'M12 2c0 6 4 10 10 10-6 0-10 4-10 10 0-6-4-10-10-10 6 0 10-4 10-10ZM19 2v5m-2.5-2.5h5'
const states: Record<WishState, string> = {
  pending: say('待审核', 'In review'),
  published: say('征集中', 'Open'),
  planned: say('已采纳', 'Planned'),
  delivered: say('已实现', 'Delivered'),
  rejected: say('未通过', 'Declined'),
  hidden: say('已隐藏', 'Hidden'),
}
const route = '/wishes'
export function openWishes(section: HTMLElement, actor: string, login: () => void) {
  section.classList.add('wishes')
  const head = node('div', 'wish-lead'),
    mark = node('div', 'wish-mark'),
    intro = node('div')
  mark.append(symbol(spark))
  intro.append(
    node('h3', '', say('你想玩什么？', 'What would you play?')),
    node('p', '', say('分享游戏创意，投票支持喜欢的愿望。', 'Pitch a game or vote for your favorites.')),
  )
  head.append(
    mark,
    intro,
    button(say('写愿望', 'New wish'), () => (actor ? compose() : login()), 'social-primary'),
  )
  const filters = node('div', 'wish-switch'),
    list = node('div', 'wish-list')
  let current: WishView = 'latest',
    generation = 0
  function render() {
    generation++
    section.querySelector('.wish-form')?.remove()
    head.hidden = filters.hidden = list.hidden = false
    for (const tab of filters.querySelectorAll('button'))
      tab.setAttribute('aria-pressed', String(tab.dataset.view === current))
    list.replaceChildren()
    void load()
  }
  function compose(item?: Wish) {
    const box = node('form', 'wish-form')
    const title = node('input'),
      detail = node('textarea')
    const cancel = button(say('取消', 'Cancel'), render, 'social-secondary')
    const save = node(
      'button',
      'social-primary',
      item ? say('提交举报', 'Report') : say('提交审核', 'Submit'),
    )
    const field = (label: string, el: HTMLElement) => {
      const wrap = node('label', '', label)
      wrap.append(el)
      return wrap
    }
    const note = node(
      'p',
      'wish-note',
      item
        ? say('举报仅发送给运营人员。', 'Reports go only to moderators.')
        : say(
            '审核通过后公开，可在「我的」查看反馈。',
            'Approved wishes go public. See replies under Mine.',
          ),
    )
    box.append(node('h3', '', item ? item.title : say('写下你的愿望', 'New wish')))
    if (!item) {
      title.required = true
      title.minLength = 2
      title.maxLength = 60
      title.name = 'title'
      title.placeholder = say('例如，双人合作的节奏游戏', 'For example, a co-op rhythm game')
      box.append(field(say('标题 · 2–60 字', 'Title · 2–60 characters'), title))
    }
    detail.name = 'detail'
    detail.maxLength = item ? 240 : 600
    detail.minLength = 2
    detail.required = true
    detail.rows = 4
    box.append(
      field(
        item
          ? say('举报原因 · 2–240 字', 'Reason · 2–240 characters')
          : say('玩法描述 · 2–600 字', 'Description · 2–600 characters'),
        detail,
      ),
      note,
    )
    const actions = node('div', 'wish-actions')
    actions.append(cancel, save)
    box.append(actions)
    let nonce = newRequestId()
    box.oninput = () => {
      nonce = newRequestId()
    }
    box.onsubmit = async (e) => {
      e.preventDefault()
      if (save.disabled) return
      save.disabled = cancel.disabled = true
      title.readOnly = detail.readOnly = true
      try {
        if (item) await api(route + '/' + item.id + '/report', { reason: detail.value }, actor)
        else await api(route, { title: title.value, detail: detail.value, nonce }, actor)
        if (!box.isConnected) return
        if (!item) current = 'mine'
        render()
        notify(item ? say('已举报', 'Reported') : say('已提交审核', 'Submitted'))
      } catch (e) {
        note.textContent = (e as Error).message
      } finally {
        save.disabled = cancel.disabled = false
        title.readOnly = detail.readOnly = false
      }
    }
    head.hidden = filters.hidden = list.hidden = true
    section.append(box)
    ;(item ? detail : title).focus()
  }
  function card(item: Wish) {
    const row = node('article', 'wish-card'),
      meta = node('div', 'wish-meta')
    row.dataset.id = item.id
    meta.append(
      node('strong', '', item.author),
      node('time', '', new Date(item.created).toLocaleDateString(locale)),
      node('span', 'wish-state', states[item.state]),
    )
    row.append(meta, node('h3', '', item.title), node('p', 'wish-body', item.detail))
    if (item.feedback) {
      const note = node('aside')
      note.append(node('strong', '', say('运营反馈', 'Team reply')), node('p', '', item.feedback))
      row.append(note)
    }
    if (['published', 'planned', 'delivered'].includes(item.state)) {
      const actions = node('div', 'wish-actions')
      const vote = button(
        '',
        async () => {
          if (!actor) return login()
          const result = await api<Pick<Wish, 'votes' | 'voted'>>(
            route + '/' + item.id + '/vote',
            { on: !item.voted },
            actor,
          )
          Object.assign(item, result)
          if (current === 'voted' && !item.voted) render()
          else caption()
        },
        'wish-vote',
      )
      function caption() {
        vote.textContent =
          (item.voted ? say('已支持', 'Voted') : say('支持', 'Vote')) + '  ' + item.votes
        vote.prepend(symbol('M6 12l6-6 6 6m-6-6v13'))
        vote.setAttribute('aria-pressed', String(item.voted))
      }
      caption()
      actions.append(vote)
      if (import.meta.env.VITE_NEXT === '1') {
        const thread = node('section', 'wish-thread')
        const url = route + '/' + item.id + '/discussion'
        const loadThread = async () => {
          const data = await api<{
            games: { game: string; title: string }[]
            comments: { author: string; body: string }[]
          }>(url, undefined, actor)
          thread.replaceChildren(node('b', '', say('愿望 #', 'Wish #') + item.id))
          for (const game of data.games) {
            const link = node('a', '', say('试玩 · ', 'Play · ') + game.title)
            link.href = '/p/' + encodeURIComponent(game.game)
            thread.append(link)
          }
          for (const c of data.comments) {
            const reply = node('p', '', c.body)
            reply.prepend(node('strong', '', c.author + ' · '))
            thread.append(reply)
          }
          if (!data.comments.length)
            thread.append(
              node('small', '', say('还没有讨论，来聊聊玩法吧。', 'Be the first to discuss this idea.')),
            )
          const input = node('textarea')
          input.maxLength = 320
          input.placeholder = say('回复这个愿望', 'Reply to this wish')
          let nonce = newRequestId()
          input.oninput = () => {
            nonce = newRequestId()
          }
          const send = button(
            say('发表回复', 'Send'),
            async () => {
              if (!actor) return login()
              if (!input.value.trim()) return input.focus()
              input.readOnly = true
              try {
                await api(url, { nonce, body: input.value }, actor)
                await loadThread()
              } finally {
                input.readOnly = false
              }
            },
            'social-primary',
          )
          thread.append(input, send)
        }
        const toggle = button(
          say('讨论与作品', 'Discuss'),
          async () => {
            if (thread.isConnected) {
              thread.remove()
              toggle.setAttribute('aria-expanded', 'false')
              return
            }
            await loadThread()
            row.append(thread)
            thread.scrollIntoView({ block: 'nearest' })
            toggle.setAttribute('aria-expanded', 'true')
          },
          'wish-flag',
        )
        actions.append(toggle)
      }
      if (!item.mine && actor) {
        const flag = button(
          item.reported ? say('已举报', 'Reported') : say('举报', 'Report'),
          () => compose(item),
          'wish-flag',
        )
        flag.disabled = item.reported
        actions.append(flag)
      }
      row.append(actions)
    }
    return row
  }
  async function load(cursor?: string) {
    const stamp = generation
    const status = node('p', 'cp-state', say('正在读取…', 'Loading…'))
    list.append(status)
    try {
      const page = await api<WishPage>(
        route + '?view=' + current + (cursor ? '&cursor=' + cursor : ''),
        undefined,
        actor,
      )
      if (stamp !== generation || !section.isConnected) return
      if (!page.items.length && !cursor) {
        status.textContent =
          current === 'latest'
            ? say('还没有公开愿望，来分享第一个创意吧。', 'No public wishes yet. Share the first idea.')
            : say('暂时没有愿望。', 'Nothing here yet.')
        return
      }
      status.remove()
      for (const item of page.items) list.append(card(item))
      if (page.cursor) {
        const more = button(
          say('加载更多', 'Load more'),
          () => {
            more.remove()
            return load(page.cursor!)
          },
          'social-secondary',
        )
        list.append(more)
      }
    } catch (e) {
      if (stamp === generation)
        status.replaceChildren(
          (e as Error).message,
          button(
            say('重试', 'Retry'),
            () => {
              status.remove()
              return load(cursor)
            },
            'social-link',
          ),
        )
    }
  }
  for (const [view, label] of [
    ['latest', say('最新', 'Latest')],
    ['planned', say('已采纳', 'Planned')],
    ['voted', say('已支持', 'Voted')],
    ['mine', say('我的', 'Mine')],
  ] as const) {
    const tab = button(label, () => {
      if (!actor && (view === 'voted' || view === 'mine')) return login()
      current = view
      render()
    })
    tab.dataset.view = view
    filters.append(tab)
  }
  section.append(head, filters, list)
  render()
}
