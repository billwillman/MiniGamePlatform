import { copyText, msg, say, testLogin } from '@mini/web-shared'
import { lab } from '../cache/catalog'
import { openCareer } from './career'
import {
  career,
  challenge as hasChallenges,
  recent,
  graphics,
  directory,
  delivery,
} from '../feed/catalog'
import type { Community, LoginChallenge } from '@mini/contracts'
import type { Game } from '../feed/catalog'
import { api, gamePath, PlayerAccount } from './player-api'
import './community.css'

import { button, node, notify, symbol } from './community-ui'
import { CommunityPages, type OpenGame } from './community-pages'
export { notify } from './community-ui'
const accountPath = 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 6 0 0 1 16 0v2'
const chatPath = 'M21 11a9 8 0 0 1-9 8l-4-.5L3 21l1-5a9 8 0 1 1 17-5ZM8 10h8m-8 4h5'
const likePath = 'M7 10v11H3V10h4Zm0 0c4-3 4-8 6-8s2 4 1 7h5q3 0 2 4l-2 6q0 2-3 2H7'
export class CommunityPanel {
  private pages?: CommunityPages
  private dialog = node('dialog', 'social-dialog')
  private body = node('div', 'social-body')
  private title = node('h2')
  private account = button(
    '',
    () => {
      if (import.meta.env.VITE_IP_STAGING === '1' && this.accountState.identity.needsTestPassword)
        return this.passwordForm(this.accountState.identity.player?.email)
      return this.pages ? this.pages.profile() : this.profile()
    },
    'profile',
  )
  private talk = button('', () => this.comments(), 'circle')
  private like = button('', () => this.react(), 'circle')
  private game?: Game
  private community?: Community
  private stamp = 0
  constructor(
    private accountState: PlayerAccount,
    private sync: () => void,
    private leave: () => Promise<void>,
  ) {
    document.body.classList.add('online')
    this.account.id = 'account'
    const player = accountState.identity.player
    this.account.append(symbol(accountPath), node('span', '', player ? msg('我的') : msg('登录')))
    this.account.setAttribute('aria-label', player ? msg('我的账号') : msg('登录'))
    document.querySelector('.tools')!.append(this.account)
    this.talk.id = 'talk'
    this.talk.setAttribute('aria-label', msg('评论'))
    this.talk.append(symbol(chatPath))
    this.like.id = 'like'
    this.like.append(symbol(likePath))
    this.like.setAttribute('aria-label', msg('点赞'))
    document.querySelector('#favorite')!.before(this.like, this.talk)
    const top = node('div', 'dialog-head')
    const exit = button('', () => this.dialog.close(), 'circle')
    exit.append(symbol('M6 6l12 12M6 18 18 6'))
    exit.setAttribute('aria-label', msg('关闭面板'))
    this.title.id = 'social-title'
    this.dialog.setAttribute('aria-labelledby', this.title.id)
    top.append(this.title, exit)
    this.dialog.append(top, this.body)
    document.body.append(this.dialog)
    this.dialog.onclose = () => this.sync()
  }
  get open() {
    return this.dialog.open
  }
  install(play?: OpenGame) {
    this.pages ??= new CommunityPages({
      actor: this.accountState.actor,
      show: (title, body, shortcut) => {
        this.show(title, body)
        if (shortcut) this.title.after(shortcut)
        this.dialog.classList.add('community-expanded')
      },
      close: () => this.dialog.close(),
      login: () => this.login(),
      settings: () => this.profile(),
      leave: this.leave,
      play,
      refresh: () => (this.game ? this.refresh() : Promise.resolve()),
    })
    if (import.meta.env.VITE_NEXT === '1') {
      const params = new URLSearchParams(location.search),
        author = params.get('author')
      if (params.has('signin') && !this.accountState.actor) this.login()
      else if (author) this.pages.profile(author)
    }
    return this.pages
  }
  private show(title: string, ...children: HTMLElement[]) {
    this.dialog.classList.remove('community-expanded')
    this.dialog.querySelector('.cp-offline')?.remove()
    this.title.textContent = title
    this.body.replaceChildren(...children)
    this.body.scrollTop = 0
    if (!this.open) this.dialog.showModal()
    this.sync()
  }
  private restart() {
    const url = new URL(location.href)
    const back = url.searchParams.get('signin')
    if (import.meta.env.VITE_NEXT === '1' && back && /^[a-z0-9-]{1,64}$/.test(back))
      return location.replace('/p/' + back)
    if (this.game) url.searchParams.set('game', this.game.id)
    location.replace(url.href)
  }
  private profile() {
    const player = this.accountState.identity.player
    if (!player) {
      this.login()
      return
    }
    const profile = node('div', 'account-info')
    profile.append(symbol(accountPath), node('strong', '', player.name), node('small', '', player.email))
    this.show(
      msg('我的账号'),
      profile,
      ...(career ? [button(msg('战绩与成就'), () => openCareer(player.id), 'career-entry')] : []),
      node('p', '', document.querySelector('#cloud')!.textContent || msg('登录后同步游戏进度与收藏。')),
      button(
        msg('重新读取存档'),
        async () => {
          await this.leave()
          this.restart()
        },
        'social-primary',
      ),
      button(
        msg('退出登录'),
        async () => {
          await this.leave()
          await api('/logout', {}, player.id)
          if (import.meta.env.VITE_P50 === '1')
            try {
              localStorage.removeItem('flipplay.owner.v2')
            } catch {}
          this.restart()
        },
        'social-secondary',
      ),
    )
  }
  private passwordForm(existingEmail?: string) {
    if (import.meta.env.VITE_IP_STAGING !== '1') return
    const form = testLogin(
      'player',
      async (action, data) => {
        await this.leave()
        await api('/' + action, data, this.accountState.actor)
        this.restart()
      },
      existingEmail,
    )
    this.show(existingEmail ? say('设置内测密码', 'Set test password') : msg('登录 FlipPlay'), form)
  }
  private login() {
    if (import.meta.env.VITE_IP_STAGING === '1') return this.passwordForm()
    const email = node('input')
    email.type = 'email'
    email.autocomplete = 'email'
    email.placeholder = msg('邮箱地址')
    email.maxLength = 254
    const send = button(
      msg('获取验证码'),
      async () => {
        if (!email.value || !email.checkValidity()) throw Error(msg('请输入有效的邮箱地址'))
        const challenge = await api<LoginChallenge>('/code', { email: email.value })
        if (!this.open || !email.isConnected) return
        const code = node('input')
        code.autocomplete = 'one-time-code'
        code.inputMode = 'numeric'
        code.maxLength = 6
        code.placeholder = msg('6 位验证码')
        const folder =
          challenge.delivery === 'p9-local'
            ? lab
            : career
              ? 'P8'
              : hasChallenges
                ? 'P7'
                : recent
                  ? 'P6'
                  : graphics
                    ? 'P5'
                    : directory
                      ? 'P4'
                      : delivery
                        ? 'P3'
                        : 'P2'
        const path = node(
          'code',
          'mail-file',
          '%LOCALAPPDATA%\\MiniGamePlatform\\' + folder + '\\mail\\' + challenge.file,
        )
        const confirm = button(
          msg('登录并同步'),
          async () => {
            if (!/^\d{6}$/.test(code.value)) throw Error(msg('请输入 6 位数字'))
            await this.leave()
            await api('/login', { id: challenge.id, code: code.value })
            this.restart()
          },
          'social-primary',
        )
        const copy = button(
          msg('复制文件路径'),
          async () => {
            const copied = await copyText(path)
            if (!copied) notify(say('请长按或选中路径手动复制', 'Select the path and copy it manually'))
            else notify(msg('已复制，可粘贴到文件资源管理器'))
          },
          'social-secondary',
        )
        code.onkeydown = (e) => {
          if (e.key === 'Enter') confirm.click()
        }
        this.show(
          msg('输入验证码'),
          ...(challenge.delivery === 'email'
            ? [node('p', '', msg('验证码已发送到你的邮箱，请在 5 分钟内输入。'))]
            : [
                node('p', '', msg('验证码已写入本机开发信箱，5 分钟内有效。打开下面的文件查看验证码。')),
                path,
                copy,
              ]),
          code,
          confirm,
          button(msg('更换邮箱或重新获取'), () => this.login(), 'social-link'),
        )
        code.focus()
      },
      'social-primary',
    )
    email.onkeydown = (e) => {
      if (e.key === 'Enter') send.click()
    }
    this.show(
      msg('登录 FlipPlay'),
      node('p', '', msg('登录后可跨设备继续游戏、同步收藏、点赞和评论。游客也可以直接玩。')),
      email,
      send,
      ...(this.pages
        ? []
        : [node('small', '', msg('本地开发模式 · 验证码仅写入这台电脑，不向外发送邮件。'))]),
    )
    email.focus()
  }
  async attach(game: Game) {
    this.game = game
    this.community = undefined
    this.paint()
    await this.refresh()
  }
  private async refresh() {
    const stamp = ++this.stamp
    const result = await api<Community>(
      gamePath(this.game!.id) + '/community',
      undefined,
      this.accountState.actor,
    )
    if (stamp !== this.stamp) return
    this.community = result
    this.paint()
  }
  private paint() {
    const liked = this.community?.liked ?? false
    this.like.setAttribute('aria-pressed', String(liked))
    this.like.title = (liked ? msg('取消点赞') : msg('点赞')) + ' · ' + (this.community?.likes ?? 0)
    this.like.setAttribute('aria-label', liked ? msg('取消点赞') : msg('点赞'))
    this.talk.title = msg('评论 · ') + (this.community?.comments.length ?? 0)
    this.like.dataset.total = this.community?.likes ? String(this.community.likes) : ''
    this.talk.dataset.total = this.community?.comments.length
      ? String(this.community.comments.length)
      : ''
  }
  private async react() {
    if (!this.accountState.actor) {
      this.login()
      return
    }
    const game = this.game
    if (!game) return
    if (!this.community) await this.refresh()
    if (this.game !== game || !this.community) return
    await api(
      gamePath(game.id) + '/reactions',
      { kind: 'like', on: !this.community.liked },
      this.accountState.actor,
    )
    await this.refresh()
  }
  private async comments() {
    const game = this.game
    if (!game) return
    if (this.pages) return this.pages.comments(game.id, game.title, undefined, game)
    const path = gamePath(game.id) + '/comments'
    const actor = this.accountState.actor
    const list = node('div', 'replies')
    const editor = node('div', 'post')
    const text = node('textarea')
    text.placeholder = msg('分享你的感受…')
    text.maxLength = 280
    text.rows = 2
    const post = button(
      msg('发布'),
      async () => {
        if (!text.value.trim()) throw Error(msg('请先填写评论'))
        await api(path, { body: text.value }, actor)
        if (list.isConnected) await this.comments()
      },
      'social-primary',
    )
    if (actor) editor.append(text, post)
    else editor.append(button(msg('登录后发表评论'), () => this.login(), 'social-primary'))
    list.append(node('p', '', msg('正在读取评论…')))
    this.show(msg('评论'), editor, list)
    try {
      await this.refresh()
    } catch {
      list.replaceChildren(button(msg('读取失败，点击重试'), () => this.comments(), 'social-link'))
      return
    }
    if (!list.isConnected || !this.community) return
    list.replaceChildren()
    this.title.textContent = msg('评论 · ') + this.community.comments.length
    for (const item of this.community.comments) {
      const row = node('article')
      const report = button(
        item.reported ? msg('已举报') : msg('举报'),
        async () => {
          await api(path + '/' + item.id + '/report', {}, actor)
          report.textContent = msg('已举报')
          report.hidden = true
          notify(msg('已提交运营审核'))
        },
        'social-link',
      )
      if (actor && !item.reported) row.append(report)
      row.append(
        node('strong', '', item.author),
        node('small', '', new Date(item.created).toLocaleString('zh-CN')),
        node('p', '', item.body),
      )
      list.append(row)
    }
    if (!list.childElementCount) list.append(node('p', '', msg('还没有评论，来聊聊这款游戏吧。')))
  }
}

export function installCommunity(panel: CommunityPanel, play?: OpenGame) {
  return panel.install(play)
}
