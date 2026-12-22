import { requestId as newRequestId } from '@mini/web-shared'
import { reportWork, shareWork, updates } from './work-actions'
import { audienceRatings, contentLabels } from '@mini/contracts'
import { ratingName, labelNames, contentSummary } from '@mini/web-shared'
import { saveAuthorized } from '../cache/authorized'
import type { Game } from '../feed/catalog'
import { say, languageButton, locale } from '@mini/web-shared'
import { openWishes } from './wishes'
import { msg } from '@mini/web-shared'
import {
  avatarIds,
  type DiscoveryChannel,
  type DiscoveryGame,
  type DiscoveryPage,
  type PublicPlayer,
  type Person,
  type SocialComment,
  type SocialInbox,
  type SocialPage,
  type UserProfile,
} from '@mini/contracts'
import { gameRoot } from '@mini/web-shared'
import { openCareer } from './career'
import { api, gamePath } from './player-api'
import { button, node, notify, symbol } from './community-ui'
import './community-pages.css'

export type OpenGame = (id: string) => void | Promise<void>
type Shell = {
  actor: string
  show: (title: string, body: HTMLElement, shortcut?: HTMLElement) => void
  close: () => void
  login: () => void
  settings: () => void
  leave: () => Promise<void>
  play?: OpenGame
  refresh: () => Promise<void>
}
type Back = () => void
const compass = 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM16 8l-2.6 5.4L8 16l2.6-5.4Z'
const bell = 'M5 10a7 7 0 0 1 14 0c0 5 2 5 2 7H3c0-2 2-2 2-7ZM10 20q2 3 4 0'
const play = 'M7 4l13 8-13 8V4Z'
const avatars: Record<string, [string, string]> = {
  '': [msg('默认'), 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-1a8 6 0 0 1 16 0v1'],
  star: [msg('星星'), 'm12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z'],
  leaf: [msg('嫩叶'), 'M5 17Q0 7 20 3q1 20-13 15M3 21 15 9'],
  bolt: [msg('闪电'), 'M13 2 4 14h7l-1 8 10-12h-8Z'],
  moon: [msg('月亮'), 'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z'],
  heart: [msg('爱心'), 'M12 21C-8 7 7-2 12 7c5-9 20 0 0 14Z'],
}
const avatar = (id: string) => {
  const picture = node('span', 'cp-avatar')
  picture.dataset.avatar = id
  picture.append(symbol(avatars[id]?.[1] ?? avatars[''][1]))
  picture.setAttribute('aria-hidden', 'true')
  return picture
}
const time = (date: string) =>
  new Date(date).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
const mounted = (el: HTMLElement) => el.isConnected && !!el.closest('dialog[open]')
const product = import.meta.env.VITE_P39 === '1'
function choice(title: string, options: string[][], value: string, update: (choice: string) => void) {
  const select = node('select', 'cp-choice')
  select.setAttribute('aria-label', title)
  for (const [key, name] of options) select.append(new Option(name, key))
  select.value = value
  select.onchange = () => update(select.value)
  return select
}
const orders = [
  ['new', say('最新作品', 'Newest')],
  ['old', say('最早作品', 'Oldest')],
]
const path = (id: string) => '/social/players/' + encodeURIComponent(id)
const stack = (...children: HTMLElement[]) => {
  const box = node('div', 'cp-stack')
  box.append(...children)
  return box
}
function field(title: string, el: HTMLElement) {
  const label = node('label', 'cp-field', title)
  label.append(el)
  return label
}

// Each load is bound to its container. Replacing a page invalidates pending
// responses from a previous tab, search, or dialog without updating the stage.
async function load(box: HTMLElement, fetchPage: () => Promise<void>) {
  const state = node('p', 'cp-state', msg('正在读取…'))
  state.setAttribute('role', 'status')
  box.append(state)
  try {
    await fetchPage()
    state.remove()
  } catch (error) {
    if (!mounted(state)) return
    state.textContent = (error as Error).message
    state.append(
      button(
        msg('重试'),
        () => {
          state.remove()
          return load(box, fetchPage)
        },
        'social-link',
      ),
    )
  }
}

export class CommunityPages {
  private content = { rating: '', label: '', exclude: '', played: '', sort: 'new' }
  private inboxButton = button('', () => this.inbox(), 'circle')
  private lastFilter?: [DiscoveryChannel, string, string, string[]]
  private wishUnread = false
  private actor: string
  constructor(private shell: Shell) {
    this.actor = shell.actor
    document.body.classList.add('with-community')
    const discover = button(
      msg('发现'),
      () => (this.lastFilter ? this.discover(...this.lastFilter) : this.discover()),
      'cp-discover',
    )
    discover.id = 'discover'
    discover.prepend(symbol(compass))
    this.inboxButton.id = 'inbox'
    this.inboxButton.setAttribute('aria-label', msg('互动通知'))
    this.inboxButton.append(symbol(bell))
    this.inboxButton.hidden = !this.actor
    for (const trigger of [discover, this.inboxButton]) trigger.setAttribute('aria-haspopup', 'dialog')
    document.querySelector('.brand')!.after(discover)
    document.querySelector('#account')!.before(this.inboxButton)
    const nav = document.querySelector<HTMLElement>('.rail-head nav')!
    const home = nav.parentElement!
    const narrow = matchMedia('(max-width:760px), (max-aspect-ratio:1/1)')
    const align = () => {
      if (narrow.matches) discover.after(nav)
      else home.prepend(nav)
    }
    narrow.addEventListener('change', align)
    align()
    if (this.actor) void this.badge()
  }
  private get<T>(url: string) {
    return api<T>(url, undefined, this.actor)
  }
  private async badge() {
    try {
      const { unread } = await this.get<SocialInbox>('/social/inbox?peek=1')
      if (import.meta.env.VITE_NEXT === '1')
        this.wishUnread = await updates(this.actor).catch(() => false)
      this.inboxButton.classList.toggle('cp-unread', unread || this.wishUnread)
      this.inboxButton.title = unread ? msg('有未读互动') : msg('互动通知')
    } catch {
      /* Inbox remains available if the optional indicator is unavailable. */
    }
  }
  private show(title: string, back?: Back, shortcut?: HTMLElement) {
    const section = node('section', 'cp-page')
    if (back) section.append(button(msg('‹  返回'), back, 'cp-back'))
    this.shell.show(title, section, shortcut)
    return section
  }
  login() {
    this.shell.login()
  }
  private shortcut(label: string, event: string, cls = 'social-secondary') {
    return button(
      label,
      async () => {
        if (event === 'open-offline') await this.shell.leave()
        this.shell.close()
        window.dispatchEvent(new Event(event))
      },
      cls,
    )
  }
  private async play(id: string, community = false) {
    await this.shell.leave()
    this.shell.close()
    if (community) location.assign('/p/' + encodeURIComponent(id))
    else if (this.shell.play) await this.shell.play(id)
    else location.assign('/?game=' + encodeURIComponent(id))
  }
  private person(person: Person, back: Back) {
    const link = button('', () => this.profile(person.id, back), 'cp-person')
    link.append(avatar(person.avatar), node('strong', '', person.name))
    return link
  }
  private card(game: DiscoveryGame, community: boolean, back?: Back) {
    const row = node('article', 'cp-game')
    const launch = button('', () => this.play(game.id, community), 'cp-launch')
    launch.setAttribute('aria-label', msg('开玩 ') + game.title)
    let base = gameRoot(game.id, game.snapshot, 2)
    if (community) base = base.replace('/games/', '/community/')
    const image = node('img')
    image.alt = ''
    image.loading = 'lazy'
    image.decoding = 'async'
    image.src = base + game.cover
    const media = node('span', 'cp-media')
    media.append(image, node('span', 'cp-genre', game.genre), symbol(play))
    launch.append(media, node('strong', '', game.title), node('span', 'cp-hint', game.hint))
    const stats = node('div', 'cp-stats')
    if (back && game.author) stats.append(this.person(game.author, back))
    else stats.append(node('small', '', game.author?.name || 'FlipPlay'))
    const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact' })
    stats.append(
      node(
        'small',
        '',
        compact.format(game.plays) + msg(' 次开玩 · ') + compact.format(game.likes) + msg(' 赞'),
      ),
    )
    row.append(launch, stats)
    if (product)
      row.append(
        node(
          'small',
          'cp-marks',
          contentSummary(game) + (game.played ? ' · ' + say('玩过', 'Played') : ''),
        ),
      )
    if (import.meta.env.VITE_NEXT === '1')
      row.append(
        button(say('分享 · 二维码', 'Share · QR'), () => shareWork(game, community), 'social-link'),
      )
    return row
  }
  discover(channel: DiscoveryChannel = 'recommended', preset = '', query = '', known: string[] = []) {
    if (channel === 'following' && !this.actor) return this.login()
    const p20 = import.meta.env.VITE_PHASE === 'p20'
    const offline = this.shortcut(
      msg('离线游戏'),
      'open-offline',
      p20 ? 'offline-shortcut' : 'cp-offline',
    )
    const quick = node('div', 'cp-actions-top cp-offline')
    if (p20) quick.append(offline, languageButton())
    const section = this.show(
      product && locale === 'ja' ? msg('发现') : msg('发现游戏'),
      undefined,
      p20 ? quick : offline,
    )
    section.classList.add('cp-discovery')
    const filter = node('div', 'cp-filter')
    const tabs = node('div', 'cp-tabs')
    const categories = node('div', 'cp-genres')
    const results = node('div')
    let genre = preset,
      term = query,
      genres = known
    const channels: Record<DiscoveryChannel, string> = {
      recommended: msg('推荐游戏'),
      community: msg('社区作品'),
      following: msg('我的关注'),
    }
    for (const option of Object.keys(channels) as DiscoveryChannel[]) {
      const tab = button(channels[option], () => this.discover(option))
      tab.setAttribute('aria-pressed', String(channel === option))
      tabs.append(tab)
    }
    const input = node('input')
    input.type = 'search'
    input.enterKeyHint = 'search'
    input.placeholder =
      import.meta.env.VITE_NEXT === '1'
        ? say('搜索游戏、作者或类型', 'Search games, creators or genres')
        : msg('搜索游戏或类型')
    input.setAttribute('aria-label', input.placeholder)
    input.maxLength = 80
    input.value = term
    const search = node('form', 'cp-search')
    search.onsubmit = (e) => {
      e.preventDefault()
      term = input.value.trim()
      refresh()
    }
    input.oninput = () => {
      if (!input.value && term) {
        term = ''
        refresh()
      }
    }
    const submit = node('button', 'social-secondary', msg('搜索'))
    submit.type = 'submit'
    search.append(input, submit)
    const back = () => this.discover(channel, genre, term, genres)
    const chips = () => {
      categories.replaceChildren()
      for (const name of ['', ...genres]) {
        const chip = button(name || msg('全部分类'), () => {
          genre = name
          for (const el of categories.querySelectorAll('button'))
            el.setAttribute('aria-pressed', String(el === chip))
          refresh()
        })
        chip.setAttribute('aria-pressed', String(genre === name))
        categories.append(chip)
      }
    }
    const refresh = () => {
      const grid = node('div', 'cp-grid')
      results.replaceChildren(grid)
      const read = (before?: string) =>
        load(grid, async () => {
          const params = new URLSearchParams({ channel, genre, q: term })
          if (product)
            for (const [key, value] of Object.entries(this.content)) if (value) params.set(key, value)
          if (import.meta.env.VITE_NEXT === '1') {
            params.set('stats', 'snapshot')
            params.set('lang', locale)
          }
          if (before) params.set('before', before)
          if (import.meta.env.VITE_P50 === '1' && channel === 'recommended' && !before && term && this.actor) {
            const id = newRequestId()
            params.set('searchId', id)
            let clicked = false
            grid.addEventListener('click', (event) => {
              if (!clicked && (event.target as HTMLElement).closest('.cp-launch')) {
                clicked = true
                void api('/social/search-click', { id }, this.actor, true).catch(() => {})
              }
            }, true)
          }
          const data = await this.get<DiscoveryPage>('/social/discover?' + params)
          if (!mounted(grid)) return
          if (!before && !genre && !term) {
            genres = data.genres
            chips()
          }
          this.lastFilter = [channel, genre, term, genres]
          if (!data.items.length && !before)
            grid.append(
              node(
                'p',
                'cp-state',
                channel === 'following' && !term && !genre
                  ? msg('关注创作者后，可以在这里找到他们的社区作品。')
                  : msg('没有符合条件的游戏，试试其他分类或关键词。'),
              ),
            )
          for (const game of data.items) grid.append(this.card(game, channel !== 'recommended', back))
          this.more(grid, data.next, read)
        })
      void read()
    }
    if (p20) {
      const name = say('许愿广场', 'Wishes')
      const entry = button(name, () => {
        this.lastFilter = [channel, genre, term, genres]
        const board = this.show(name, back)
        openWishes(board, this.actor, () => this.login())
      })
      entry.id = 'wishes'
      tabs.append(entry)
    }
    filter.append(tabs, search)
    if (import.meta.env.VITE_P50 === '1' && channel === 'recommended') {
      void this.get<{title: string}[]>('/social/trending?lang=' + locale).then(rows => {
        if (!rows.length || !mounted(filter)) return
        const hot = node('div', 'cp-genres')
        hot.append(node('small', '', say('热搜', 'Trending')))
        for (const item of rows) hot.append(button(item.title, () => {
          input.value = term = item.title
          refresh()
        }))
        filter.append(hot)
      }).catch(() => {})
    }
    section.append(filter, categories)
    if (product) {
      const controls = node('div', 'cp-controls')
      const add = (key: keyof CommunityPages['content'], title: string, items: string[][]) => {
        const choices = key === 'sort' ? items : [['', title], ...items]
        controls.append(
          choice(title, choices, this.content[key], (value) => {
            this.content[key] = value
            refresh()
          }),
        )
      }
      const labels = contentLabels.map((k) => [k, labelNames[k]])
      add('sort', say('作品排序', 'Sort works'), orders)
      add(
        'rating',
        say('全部评级', 'All ratings'),
        [...audienceRatings, 'unrated'].map((k) => [k, ratingName(k)]),
      )
      add('label', say('包含标签', 'Include'), labels)
      add(
        'exclude',
        say('排除标签', 'Exclude'),
        labels.map(([k, name]) => [k, '− ' + name]),
      )
      if (this.actor)
        add('played', say('游玩记录', 'History'), [
          ['yes', say('玩过', 'Played')],
          ['no', say('未玩过', 'Unplayed')],
        ])
      const reset = button(
        say('重置筛选', 'Reset filters'),
        () => {
          this.content = { rating: '', label: '', exclude: '', played: '', sort: 'new' }
          this.discover(channel)
        },
        'social-link',
      )
      controls.append(reset)
      const options = node('details', 'cp-options')
      const summary = node('summary', '', say('内容筛选与排序', 'Filters and order'))
      options.open = Object.entries(this.content).some(([k, v]) => (k === 'sort' ? v !== 'new' : !!v))
      options.append(
        summary,
        controls,
        node(
          'small',
          '',
          say(
            '评级与标签由作者填写。排除标签时不显示未填写标签的作品。',
            'Creators supply ratings and labels. Exclusions also hide works with no label information.',
          ),
        ),
      )
      section.append(options)
    }
    if (import.meta.env.VITE_MULTIPLAYER === '1') {
      const entry = button(
        '',
        async () => {
          const { openRooms } = await import('./rooms')
          if (!section.isConnected || !section.closest('dialog[open]')) return
          this.lastFilter = [channel, genre, term, genres]
          openRooms(this.show(say('联机对战', 'Multiplayer'), back), this.actor, () => this.login())
        },
        'orbit-entry',
      )
      entry.id = 'multiplayer'
      entry.append(
        node('span', 'orbit-badge', '1v1'),
        node('strong', '', say('星轨四连', 'Orbit Four')),
        node('span', 'orbit-link', say('联机对战  →', 'Play online  →')),
      )
      section.append(entry)
    }
    section.append(results)
    chips()
    refresh()
  }
  private more(box: HTMLElement, next: string | null, read: (before: string) => Promise<void>) {
    if (!next) return
    const more = button(
      msg('加载更多'),
      () => {
        more.remove()
        return read(next)
      },
      'social-secondary cp-more',
    )
    box.append(more)
  }

  profile(id = this.actor, back?: Back) {
    if (!id) return this.login()
    const mine = id === this.actor
    const section = this.show(mine ? msg('个人主页') : msg('玩家主页'), back)
    const reload = () => this.profile(id, back)
    void load(section, async () => {
      const [profile, privateInfo] = await Promise.all([
        this.get<PublicPlayer>(path(id)),
        mine ? this.get<UserProfile>('/profile') : undefined,
      ])
      if (!mounted(section)) return
      const panel = node('div', 'cp-profile')
      const intro = node('div', 'cp-intro')
      const who = node('div')
      who.append(node('strong', '', profile.name))
      if (profile.creator) who.append(node('small', '', msg('创作者')))
      who.append(node('p', '', profile.bio || msg('还没有填写个人简介')))
      intro.append(avatar(profile.avatar), who)
      const counts = node('div', 'cp-counts')
      for (const list of ['following', 'followers'] as const) {
        const entry = button('', () => this.people(id, list, reload))
        entry.append(
          node('strong', '', String(profile[list])),
          list === 'following' ? msg('关注') : msg('粉丝'),
        )
        counts.append(entry)
      }
      panel.append(intro, counts)
      section.append(panel)
      if(import.meta.env.VITE_P50==='1'&&this.actor&&!profile.restricted){
        const identity=node('section','fp-identity')
        section.append(identity)
        void import('./identity').then(m=>m.identity(identity,intro.querySelector('.cp-avatar')!,this.actor,id,reload,
          friend=>this.profile(friend,reload))).catch(()=>{identity.hidden=true})
      }
      if (profile.restricted)
        section.append(node('p', 'cp-state', msg('社交功能已暂停，公开主页和评论已隐藏。')))
      const actions = node('div', 'cp-actions')
      if (privateInfo) {
        counts.append(button(msg('编辑资料'), () => this.edit(privateInfo, reload), 'social-secondary'))
        actions.append(
          button(msg('互动通知'), () => this.inbox(reload), 'social-secondary'),
          ...(import.meta.env.VITE_P39 === '1' && ['127.0.0.1', 'localhost'].includes(location.hostname)
            ? [
                button(
                  say('面对面猜拳', 'Pair and play'),
                  async () => {
                    ;(await import('./pair-play')).pairPlay(id)
                  },
                  'social-secondary pair-open',
                ),
              ]
            : []),
          button(msg('战绩与成就'), () => openCareer(id), 'social-secondary'),
          this.shortcut(msg('离线游戏'), 'open-offline'),
          this.shortcut(msg('偏好设置'), 'open-preferences'),
          button(msg('屏蔽列表'), () => this.people(id, 'blocked', reload), 'social-secondary'),
          button(msg('账号与登录'), this.shell.settings, 'social-secondary'),
        )
        const title = {
          none: msg('申请成为创作者'),
          pending: msg('创作者申请审核中'),
          active: msg('进入创作中心'),
          suspended: msg('创作权限已暂停'),
          rejected: msg('重新申请创作者'),
        }[privateInfo.creator]
        const create = button(
          title,
          async () => {
            if (privateInfo.creator === 'active') {
              await this.shell.leave()
              location.assign('/creator')
            } else this.apply(reload)
          },
          'social-primary',
        )
        create.disabled = ['pending', 'suspended'].includes(privateInfo.creator)
        section.append(actions, create)
      } else {
        const follow = button(
          profile.followed ? msg('取消关注') : msg('关注'),
          async () => {
            if (!this.actor) return this.login()
            await api(path(id) + '/follow', { on: !profile.followed }, this.actor)
            if (mounted(section)) reload()
          },
          'social-primary',
        )
        actions.append(
          follow,
          button(msg('举报'), () => this.report(profile, reload), 'social-secondary'),
          button(msg('屏蔽'), () => this.block(profile, reload, back), 'social-secondary'),
        )
        section.append(actions)
      }
      if (profile.creator && !profile.restricted) {
        let games = node('div', 'cp-grid')
        const top = node('div', 'cp-row')
        top.append(node('h3', '', msg('社区作品')))
        let order = 'rank'
        if (product)
          top.append(
            choice(
              say('作品排序', 'Sort works'),
              [['rank', say('作者排序', 'Creator order')], ...orders],
              order,
              (value) => {
                order = value
                const old = games
                games = node('div', 'cp-grid')
                old.replaceWith(games)
                void read()
              },
            ),
          )
        section.append(top, games)
        const read = (before?: string) =>
          load(games, async () => {
            const target = games
            const params = new URLSearchParams({ channel: 'community', owner: id })
            if (product) params.set('sort', order)
            if (import.meta.env.VITE_NEXT === '1') {
              params.set('stats', 'snapshot')
              params.set('lang', locale)
            }
            if (before) params.set('before', before)
            const data = await this.get<DiscoveryPage>('/social/discover?' + params)
            if (!mounted(target)) return
            for (const item of data.items) games.append(this.card(item, true))
            if (!before && !data.items.length)
              games.append(node('p', 'cp-state', msg('暂时没有公开作品。')))
            this.more(games, data.next, read)
          })
        void read()
      }
    })
  }
  private edit(profile: UserProfile, back: Back) {
    const section = this.show(msg('编辑资料'), back)
    const name = node('input')
    name.value = profile.name
    name.minLength = 2
    name.maxLength = 20
    const bio = node('textarea')
    bio.value = profile.bio
    bio.rows = 3
    bio.maxLength = 160
    const pictures = node('div', 'cp-pictures')
    let current = profile.avatar
    for (const id of avatarIds) {
      const choose = button('', () => {
        current = id
        for (const btn of pictures.querySelectorAll('button'))
          btn.setAttribute('aria-pressed', String(btn === choose))
      })
      choose.setAttribute('aria-label', avatars[id][0] + msg('头像'))
      choose.setAttribute('aria-pressed', String(id === current))
      choose.append(avatar(id))
      pictures.append(choose)
    }
    section.append(
      pictures,
      field(msg('昵称 · 2 至 20 个字符'), name),
      field(msg('个人简介 · 最多 160 个字符'), bio),
      button(
        msg('保存资料'),
        async () => {
          await api(
            '/profile',
            { name: name.value.trim(), avatar: current, bio: bio.value.trim() },
            this.actor,
          )
          if (mounted(section)) back()
        },
        'social-primary',
      ),
    )
  }
  private apply(back: Back) {
    const section = this.show(msg('申请成为创作者'), back)
    const reason = node('textarea')
    reason.rows = 4
    reason.maxLength = 240
    reason.placeholder = msg('介绍你想发布的作品')
    section.append(
      field(msg('申请理由 · 2 至 240 个字符'), reason),
      button(
        msg('提交申请'),
        async () => {
          await api('/creator/apply', { reason: reason.value.trim() }, this.actor)
          if (mounted(section)) back()
        },
        'social-primary',
      ),
    )
  }
  private report(player: Person, back: Back) {
    if (!this.actor) return this.login()
    const section = this.show(msg('举报玩家'), back)
    const reason = node('textarea')
    reason.rows = 4
    reason.maxLength = 240
    reason.placeholder = msg('请说明遇到了什么问题')
    section.append(
      node('strong', '', player.name),
      field(msg('举报原因 · 最多 240 个字符'), reason),
      button(
        msg('提交举报'),
        async () => {
          await api(path(player.id) + '/report', { reason: reason.value.trim() }, this.actor)
          if (mounted(section)) {
            back()
            notify(msg('已提交运营审核'))
          }
        },
        'social-primary',
      ),
    )
  }
  private block(player: Person, cancel: Back, back?: Back) {
    if (!this.actor) return this.login()
    const section = this.show(msg('屏蔽玩家'), cancel)
    section.append(
      node(
        'p',
        '',
        msg('屏蔽「') +
          player.name +
          msg('」后，双方会取消关注，并且无法查看彼此的主页、评论和互动通知。可以在个人主页解除屏蔽。'),
      ),
      button(
        msg('确认屏蔽'),
        async () => {
          await api(path(player.id) + '/block', { on: true }, this.actor)
          void this.shell.refresh().catch(() => {})
          void this.badge()
          if (mounted(section)) {
            if (back) back()
            else this.profile()
            notify(msg('已屏蔽'))
          }
        },
        'social-primary',
      ),
    )
  }
  private people(id: string, list: 'following' | 'followers' | 'blocked', back: Back) {
    const title = { following: msg('关注'), followers: msg('粉丝'), blocked: msg('屏蔽列表') }[list]
    const section = this.show(title, back)
    const reload = () => this.people(id, list, back)
    const read = (before?: string) =>
      load(section, async () => {
        const data = await this.get<SocialPage<Person>>(
          path(id) + '/' + list + (before ? '?before=' + before : ''),
        )
        if (!mounted(section)) return
        if (!before && !data.items.length) section.append(node('p', 'cp-state', msg('列表还是空的。')))
        for (const item of data.items) {
          const row = node('div', 'cp-row')
          if (list === 'blocked') {
            row.append(
              avatar(item.avatar),
              node('strong', '', item.name),
              button(
                msg('解除屏蔽'),
                async () => {
                  await api(path(item.id) + '/block', { on: false }, this.actor)
                  if (mounted(section)) reload()
                },
                'social-secondary',
              ),
            )
          } else row.append(this.person(item, reload))
          section.append(row)
        }
        this.more(section, data.next, read)
      })
    void read()
  }

  comments(game: string, title: string, back?: Back, current?: Game) {
    const section = this.show(msg('评论'), back)
    const reload = () => this.comments(game, title, back, current)
    if (import.meta.env.VITE_NEXT === '1' && current?.snapshot) {
      const work = { ...current, snapshot: current.snapshot }
      const tools = node('div', 'work-links')
      tools.append(
        button(say('分享 · 二维码', 'Share · QR'), () => shareWork(work, false)),
        button(say('举报作品', 'Report game'), () =>
          this.actor ? reportWork(work, this.actor, false) : this.login(),
        ),
      )
      if (work.offline === 'allow' && !work.multiplayer)
        tools.append(
          button(say('保存离线', 'Save offline'), async () => {
            await saveAuthorized(work, work.url, 'recommended')
            notify(say('已保存到离线游戏', 'Saved to offline games'))
          }),
        )
      section.append(tools)
    }
    const url = '/social' + gamePath(game) + '/comments'
    const list = node('div', 'cp-comments')
    const editor = node('div', 'post')
    const context = node('div', 'cp-context')
    const message = node('span')
    const text = node('textarea')
    text.placeholder = msg('分享你的感受…')
    text.rows = 2
    text.maxLength = 280
    let parent: string | null = null
    let draft: { body: string; parent: string | null; request: string } | undefined
    context.hidden = true
    context.append(
      message,
      button(
        msg('取消回复'),
        () => {
          parent = null
          context.hidden = true
          text.focus()
        },
        'social-link',
      ),
    )
    const post = button(
      msg('发布'),
      async () => {
        const body = text.value.trim()
        if (!body) throw Error(msg('请先填写评论'))
        if (!draft || draft.body !== body || draft.parent !== parent)
          draft = { body, parent, request: newRequestId() }
        await api(url, draft, this.actor)
        if (!mounted(section)) return
        reload()
        void this.shell.refresh().catch(() => {})
      },
      'social-primary',
    )
    if (this.actor) editor.append(text, post)
    else editor.append(button(msg('登录后发表评论'), () => this.login(), 'social-primary'))
    section.append(node('strong', 'cp-title', title), context, editor, list)
    const read = (before?: string) =>
      load(list, async () => {
        const data = await this.get<SocialPage<SocialComment>>(url + (before ? '?before=' + before : ''))
        if (!mounted(list)) return
        if (!before && !data.items.length)
          list.append(node('p', 'cp-state', msg('还没有评论，来聊聊这款游戏吧。')))
        for (const item of data.items) {
          const article = node('article', 'cp-comment')
          const author = { id: item.authorId, name: item.author, avatar: item.avatar }
          const head = node('div', 'cp-row')
          head.append(this.person(author, reload), node('small', '', time(item.created)))
          article.append(head)
          if (item.parent) article.append(node('blockquote', '', item.to + ' · ' + item.quote))
          article.append(node('p', '', item.body))
          const actions = node('div', 'cp-tools')
          if (!item.parent)
            actions.append(
              button(
                msg('回复'),
                () => {
                  if (!this.actor) return this.login()
                  parent = item.id
                  context.hidden = false
                  message.textContent = msg('回复 ') + item.author
                  text.focus()
                  editor.scrollIntoView({ block: 'center' })
                },
                'social-link',
              ),
            )
          if (this.actor && item.authorId !== this.actor) {
            const report = button(
              msg('举报'),
              async () => {
                await api(gamePath(game) + '/comments/' + item.id + '/report', {}, this.actor)
                report.replaceWith(node('small', '', msg('已举报')))
                notify(msg('已提交运营审核'))
              },
              'social-link',
            )
            actions.append(
              item.reported ? node('small', '', msg('已举报')) : report,
              button(msg('屏蔽'), () => this.block(author, reload, reload), 'social-link'),
            )
          }
          if (actions.childElementCount) article.append(actions)
          list.append(article)
        }
        this.more(list, data.next, read)
      })
    void read()
  }
  inbox(back?: Back) {
    if (!this.actor) return this.login()
    const section = this.show(msg('互动通知'), back)
    const reload = () => this.inbox(back)
    if (import.meta.env.VITE_NEXT === '1') {
      const box = node('div', 'cp-stack')
      section.append(box)
      void load(box, async () => {
        this.wishUnread = await updates(this.actor, box)
        if (this.wishUnread) this.inboxButton.classList.add('cp-unread')
      })
    }
    const labels = {
      follow: msg('关注了你'),
      reply: msg('回复了你'),
      comment: msg('评论了你的作品'),
      like: msg('赞了你的作品'),
    }
    const read = (before?: string) =>
      load(section, async () => {
        const data = await this.get<SocialInbox>('/social/inbox' + (before ? '?before=' + before : ''))
        if (!mounted(section)) return
        this.inboxButton.classList.toggle('cp-unread', data.unread || this.wishUnread)
        if (!before && !data.items.length)
          section.append(node('p', 'cp-state', msg('收到关注、回复或作品互动时，会显示在这里。')))
        const unread = data.items.filter((item) => item.unread)
        const group = stack()
        if (unread.length) {
          const mark = button(
            msg('本页标为已读'),
            async () => {
              await api('/social/inbox/read', { ids: unread.map((n) => n.id) }, this.actor)
              for (const row of group.querySelectorAll('.cp-new')) row.classList.remove('cp-new')
              mark.remove()
              void this.badge()
            },
            'social-secondary',
          )
          group.append(mark)
        }
        for (const item of data.items) {
          const row = node('article', 'cp-notice' + (item.unread ? ' cp-new' : ''))
          const head = node('div', 'cp-row')
          head.append(this.person(item.actor, reload), node('small', '', time(item.created)))
          row.append(head, node('p', '', labels[item.kind] + (item.title ? ' · ' + item.title : '')))
          if (item.body) row.append(node('blockquote', '', item.body))
          if (item.game)
            row.append(
              button(
                item.kind === 'like' ? msg('查看游戏') : msg('查看评论'),
                () => {
                  if (item.kind === 'like') return this.play(item.game!)
                  this.comments(item.game!, item.title!, reload)
                },
                'social-link',
              ),
            )
          group.append(row)
        }
        section.append(group)
        this.more(section, data.next, read)
      })
    void read()
  }
}
