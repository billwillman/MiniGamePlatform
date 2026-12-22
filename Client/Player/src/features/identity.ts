import { milestones } from '@mini/contracts'
import { say } from '@mini/web-shared'
import { api } from './player-api'
import { pending, bests, mergeGuest, flushDelayed } from '../bridge/deferred'
import { button, node, notify } from './community-ui'
import './identity.css'

type Settings = {
  revision: number
  photo: string | null
  playing: boolean
  awards: string
  boards: string
  providers: string[]
  local: boolean
  disabled: string[]
  sessions: { id: string; expires: string; current: boolean }[]
}
type View = {
  photo: string | null
  playing: string | null
  compare: { mine: string[]; other: string[] } | null
}
const pixel = 48
function preview(photo: string) {
  const cv = node('canvas', 'fp-photo')
  cv.width = cv.height = pixel
  const ctx = cv.getContext('2d')!
  const image = ctx.createImageData(pixel, pixel)
  image.data.set(Uint8Array.from(atob(photo), (x) => x.charCodeAt(0)))
  ctx.putImageData(image, 0, 0)
  return cv
}
async function upload(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 ** 2)
    throw Error(say('请选择 2 MiB 以内的 PNG、JPEG 或 WebP', 'Choose a PNG, JPEG or WebP up to 2 MiB'))
  const bitmap = await createImageBitmap(file, { resizeWidth: pixel, resizeHeight: pixel })
  const cv = node('canvas')
  cv.width = cv.height = pixel
  const ctx = cv.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0, pixel, pixel)
  bitmap.close()
  return btoa(String.fromCharCode(...ctx.getImageData(0, 0, pixel, pixel).data))
}
function group(panel: HTMLElement, title: string) {
  const box = node('details')
  box.append(node('summary', '', title))
  const body = node('section', 'fp-stack')
  box.append(body)
  panel.append(box)
  return body
}
function choice(parent: HTMLElement, title: string, selected: string) {
  const label = node('label', 'fp-row', title),
    select = node('select')
  for (const [key, text] of [
    ['private', say('仅自己', 'Only me')],
    ['mutual', say('互关好友', 'Mutuals')],
    ['all', say('公开', 'Public')],
  ])
    select.append(new Option(text, key))
  select.value = selected
  label.append(select)
  parent.append(label)
  return select
}

export async function identity(
  panel: HTMLElement,
  avatar: Element,
  actor: string,
  id: string,
  reload: () => void,
  visit: (friend: string) => void,
) {
  const read = <T>(name: string) => api<T>('/identity/' + name, undefined, actor)
  const send = (name: string, body: unknown) => api('/identity/' + name, body, actor)
  const view = await read<View>('view/' + id)
  if (!panel.isConnected) return
  if (view.photo) avatar.replaceChildren(preview(view.photo))
  if (view.playing)
    panel.append(node('strong', 'fp-playing', say('正在玩 · ', 'Playing · ') + view.playing))
  if (id !== actor) {
    const compare = group(panel, say('挑战成就对比', 'Compare challenge awards'))
    const pair = view.compare
    if (!pair)
      compare.append(
        node('small', '', say('双方都允许展示时才可对比。', 'Both players must allow sharing.')),
      )
    else {
      const line = (label: string, left: string, right: string) => {
        const row = node('div', 'fp-awards')
        row.append(node('span', '', label), node('span', '', left), node('span', '', right))
        compare.append(row)
      }
      line(say('挑战成就', 'Award'), say('我', 'Me'), say('对方', 'Them'))
      for (const m of milestones)
        line(m.title, pair.mine.includes(m.id) ? '★' : '–', pair.other.includes(m.id) ? '★' : '–')
    }
    return
  }
  const nav = node('div', 'fp-tools')
  const body = node('div', 'fp-identity')
  const back = () => {
    body.hidden = true
    nav.hidden = false
    body.replaceChildren()
  }
  const open = (fn: (slot: HTMLElement) => Promise<void>) => async () => {
    nav.hidden = true
    body.hidden = false
    // Rapid navigation detaches the old slot. A late reply can only populate that slot.
    const slot = node('div', 'fp-identity')
    body.replaceChildren(button(say('‹ 返回主页', '‹ Back'), back, 'social-link'), slot)
    try {
      await fn(slot)
    } catch (e) {
      if (!slot.isConnected) return
      back()
      throw e
    }
  }
  const header = (text: string) => node('strong', 'fp-lead', text)
  nav.append(
    button(
      say('好友在玩', 'Playing now'),
      open(async (body) => {
        const { friends } = await read<{ friends: { id: string; name: string; title: string }[] }>(
          'friends',
        )
        body.append(header(say('互关好友在玩', 'Playing now')))
        if (!friends.length)
          body.append(
            node('small', '', say('暂时没有互关好友分享游戏。', 'No shared activity right now.')),
          )
        for (const f of friends)
          body.append(button(f.name + ' · ' + f.title, () => visit(f.id), 'social-secondary'))
      }),
      'social-secondary fp-active',
    ),
    button(
      say('账号与隐私', 'Privacy'),
      open(async (body) => {
        const [settings, targets] = await Promise.all([
          read<Settings>('settings'),
          read<{ games: { id: string; title: string }[] }>('targets'),
        ])
        const box = group(body, say('头像与隐私', 'Photo and privacy'))
        box.parentElement!.setAttribute('open', '')
        const image = node('div', 'fp-row')
        let photo = settings.photo
        const file = node('input')
        file.type = 'file'
        file.accept = 'image/png,image/jpeg,image/webp'
        file.hidden = true
        const show = () => {
          image.replaceChildren()
          if (photo) image.append(preview(photo))
          image.append(button(say('上传头像', 'Photo'), () => file.click(), 'social-link'))
          if (photo)
            image.append(
              button(
                say('清除', 'Remove'),
                () => {
                  photo = null
                  show()
                },
                'social-link',
              ),
            )
        }
        file.onchange = async () => {
          try {
            if (file.files?.length) {
              photo = await upload(file.files[0])
              show()
            }
          } catch (e) {
            notify((e as Error).message)
          }
        }
        show()
        const label = node('label', 'fp-row', say('向互关好友展示正在玩', 'Share activity with mutuals'))
        const playing = node('input')
        playing.type = 'checkbox'
        playing.checked = settings.playing
        label.append(playing)
        box.append(file, image, label)
        const awards = choice(box, say('成就对比', 'Compare'), settings.awards)
        const boards = choice(box, say('榜单成绩', 'Scores'), settings.boards)
        box.append(
          button(
            say('保存隐私设置', 'Save privacy'),
            async () => {
              await send('privacy', {
                playing: playing.checked,
                awards: awards.value,
                boards: boards.value,
                revision: settings.revision,
                photo,
              })
              reload()
            },
            'social-primary fp-privacy-save',
          ),
        )
        if (targets.games.length) {
          const games = group(body, say('游戏内关注目标', 'Rival targets'))
          for (const game of targets.games) {
            const row = node('label', 'fp-row', game.title),
              check = node('input')
            check.type = 'checkbox'
            check.checked = !settings.disabled.includes(game.id)
            check.onchange = async () => {
              check.disabled = true
              try {
                await send('targets', { game: game.id, disabled: !check.checked })
              } catch (e) {
                check.checked = !check.checked
                notify((e as Error).message)
              } finally {
                check.disabled = false
              }
            }
            row.append(check)
            games.append(row)
          }
        }
        const sessions = group(body, say('登录设备与绑定', 'Sessions and bindings'))
        sessions.append(
          node('small', '', say('邮箱是基础登录方式，始终保留。', 'Email remains enabled.')),
        )
        for (const current of settings.sessions) {
          const date = new Date(current.expires).toLocaleString()
          const row = node('div', 'fp-row', say('到期 ', 'Expires ') + date)
          row.append(
            current.current
              ? node('strong', '', say('本机', 'Here'))
              : button(
                  say('退出', 'Revoke'),
                  async () => {
                    await send('session', { session: current.id })
                    row.remove()
                  },
                  'social-link',
                ),
          )
          sessions.append(row)
        }
        if (settings.local) {
          sessions.append(
            node(
              'small',
              '',
              say('以下为本地绑定演练，不会登录第三方。', 'Simulation only. No provider login.'),
            ),
          )
          for (const provider of ['demo-a', 'demo-b']) {
            let linked = settings.providers.includes(provider)
            const title = () => (linked ? say('解绑 ', 'Unlink ') : say('模拟绑定 ', 'Link ')) + provider
            const entry = button(
              title(),
              async () => {
                await send('binding', { provider, on: !linked })
                linked = !linked
                entry.textContent = title()
              },
              'social-secondary',
            )
            sessions.append(entry)
          }
        }
        const remove = group(body, say('注销预演', 'Account removal preview'))
        const summary = node('p')
        remove.append(
          button(
            say('查看影响', 'Preview impact'),
            async () => {
              const { counts: n } = await read<{ counts: Record<string, number> }>('deletion')
              summary.textContent =
                say('仅预演，未删除任何数据。', 'Preview only. No data removed. ') +
                [
                  say('存档 ', 'Saves ') + n.saves,
                  say('会话 ', 'Sessions ') + n.sessions,
                  say('作品 ', 'Works ') + n.games,
                  say('绑定 ', 'Bindings ') + n.bindings,
                  say('关系 ', 'Relations ') + n.relations,
                  say('互动 ', 'Reactions ') + n.reactions,
                ].join(' · ')
            },
            'social-secondary',
          ),
          summary,
        )
      }),
      'social-secondary fp-privacy',
    ),
    button(
      say('进度与补交', 'Sync'),
      open(async (body) => {
        const status = node('section', 'fp-stack')
        const refresh = () => {
          status.replaceChildren()
          const list = pending(actor)
          status.append(header(say('待同步 ', 'Pending ') + list.length))
          if (list.length)
            status.append(
              button(
                say('重试传输', 'Retry'),
                async () => {
                  await flushDelayed(actor)
                  refresh()
                },
                'social-secondary',
              ),
            )
          for (const { item, key, raw } of list) {
            const row = node(
              'div',
              'fp-row',
              item.game +
                ' · ' +
                (item.conflict
                  ? say('冲突或失效，已保留云端', 'Conflict, cloud kept')
                  : say('待发送', 'Pending')),
            )
            row.append(
              button(
                say('移除本机副本', 'Discard'),
                () => {
                  if (localStorage.getItem(key) === raw) localStorage.removeItem(key)
                  refresh()
                },
                'social-link',
              ),
            )
            status.append(row)
          }
          status.append(header(say('离线个人最佳 · 仅本机', 'Local best · Device only')))
          for (const item of bests(actor))
            status.append(node('small', '', item.game.split('.')[0] + ' · ' + item.score))
          if (bests('guest').length)
            status.append(
              button(
                say('合并本机游客最佳成绩', 'Merge guest bests'),
                () => {
                  mergeGuest(actor)
                  refresh()
                },
                'social-secondary fp-merge',
              ),
            )
          status.append(
            node(
              'small',
              '',
              say(
                '合并时每款取最高分。离线开局不参与榜单。补交仅限原账号和有效原局。',
                'Merges bests only. Offline starts never rank. Retries are tied to the original account and run.',
              ),
            ),
          )
        }
        refresh()
        body.append(status)
      }),
      'social-secondary fp-sync',
    ),
  )
  back()
  panel.append(nav, body)
}
