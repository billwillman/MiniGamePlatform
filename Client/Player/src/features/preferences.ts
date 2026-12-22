import { msg } from '@mini/web-shared'
import type { Preferences } from '@mini/contracts'
import { button, node } from './community-ui'
import { api, type PlayerAccount } from './player-api'
import type { Game } from '../feed/catalog'
import './preferences.css'
export function installSettings(
  account: PlayerAccount,
  current: () => Game | undefined,
  sync: () => void,
) {
  const modal = node('dialog', 'prefs'),
    heading = node('div', 'dialog-head'),
    body = node('div')
  modal.id = 'recommendation-settings'
  modal.setAttribute('aria-label', msg('推荐偏好'))
  heading.append(
    node('h2', '', msg('推荐偏好')),
    button(msg('关闭'), () => modal.close(), 'social-link'),
  )
  modal.append(heading, body)
  document.body.append(modal)
  modal.onclose = sync
  function offline() {
    location.assign('/playback.html')
  }
  async function show() {
    if (!modal.open) {
      modal.showModal()
      sync()
    }
    body.replaceChildren(node('p', '', msg('正在读取偏好…')))
    const owner = account.actor
    if (!owner) {
      body.replaceChildren(node('p', '', msg('登录后可以保存兴趣和不感兴趣的游戏。')))
      return
    }
    try {
      const data = await api<Preferences>('/preferences', undefined, owner)
      const status = node('label'),
        toggle = node('input')
      toggle.type = 'checkbox'
      toggle.checked = data.enabled
      status.append(toggle, msg(' 个性化推荐'))
      const note = node(
        'p',
        '',
        msg('选中偏好的分类，最多 8 个。关闭后不使用兴趣、关注、互动和游玩历史排序。'),
      )
      const chosen = new Set(data.genres.filter((g) => data.choices.includes(g)))
      const chips = node('div', 'prefs-tags')
      for (const genre of data.choices) {
        const chip = node('button', '', genre)
        chip.setAttribute('aria-pressed', String(chosen.has(genre)))
        chip.onclick = () => {
          if (!chosen.delete(genre)) {
            if (chosen.size >= 8) {
              note.textContent = msg('最多选 8 个，请先取消一个')
              return
            }
            chosen.add(genre)
          }
          chip.setAttribute('aria-pressed', String(chosen.has(genre)))
        }
        chips.append(chip)
      }
      const save = button(
        msg('保存并刷新推荐'),
        async () => {
          await api('/preferences', { enabled: toggle.checked, genres: [...chosen] }, owner)
          location.assign('/')
        },
        'social-primary',
      )
      body.replaceChildren(status, note, chips, save)
      const game = current()
      const mute = async (game: string, on: boolean) => {
        await api('/preferences/mute', { game, on }, owner)
        location.assign('/')
      }
      if (game) {
        body.append(
          node('h3', '', msg('当前游戏 · ') + game.title),
          node('p', '', msg(account.reasons[game.id] ?? '游戏库中的公开作品')),
        )
        if (!data.muted.some((r) => r.id === game.id))
          body.append(button(msg('不再推荐这款'), () => mute(game.id, true), 'social-link'))
      }
      body.append(node('p', '', msg('不感兴趣的作品会退出推荐，仍可通过搜索或分享链接打开。')))
      for (const m of data.muted)
        body.append(button(msg('恢复推荐 · ') + m.title, () => mute(m.id, false), 'social-link'))
    } catch (e) {
      body.replaceChildren(node('p', '', (e as Error).message))
    }
  }
  window.addEventListener('open-offline', offline)
  window.addEventListener('open-preferences', () => void show())
  const tools = node('div', 'prefs-tags')
  tools.append(
    button(msg('离线游戏'), offline),
    button(msg('推荐偏好'), show),
    button(msg('创作者中心'), () => location.assign('/creator')),
  )
  document.querySelector('dialog[aria-labelledby="guide-heading"]')!.append(tools)
  const link = node('link')
  link.rel = 'manifest'
  link.href = '/app.webmanifest'
  document.head.append(link)
  return modal
}
