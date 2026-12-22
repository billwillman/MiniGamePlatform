import { requestId as newRequestId } from '@mini/web-shared'
import type { CreatorProject, CreatorVersion } from '@mini/contracts'
import { button, field, node, notify, open, panel, request, run, workspace } from './ui'
import { preview } from './preview'
import './creator-lab.css'

type Terms = { version: string; accepted: boolean; mib: number }
type Details = Terms & {
  links: { hash: string; active: boolean; expires: string }[]
  notes: { note: string; created: string }[]
  clips: {
    slot: string
    clip: string
    status: 'pending' | 'accepted' | 'returned'
    note: string
    snapshot: string
  }[]
  live: number | null
  canRollback: boolean
}
type Test = { version: CreatorVersion; url: string; expires: string; playerOrigin: string }

function terms(data: Terms, refresh: () => Promise<void>) {
  const card = node('section', '', 'lab-box')
  card.append(
    node('strong', '单款 ' + data.mib + ' MiB · 联测与独立媒体说明 ' + data.version, 'lab-label'),
  )
  card.append(
    node(
      'small',
      '首次通过推荐审核后，单款额度从 32 提升至 64 MiB。联测链接可转发，请勿上传敏感信息。反馈供作者查看。公开展示的独立视频需通过审核。',
    ),
  )
  if (data.accepted) card.append(node('span', '本账号已确认 · 本地演示'))
  else
    card.append(
      button(
        '确认有权分享并同意本地联测说明',
        () =>
          run(async () => {
            await request('creator/terms', { version: data.version, accepted: true })
            await refresh()
          }),
        'primary lab-consent',
      ),
    )
  return card
}
export async function termsPanel() {
  const data = await request<Terms>('creator/terms')
  open('账号额度与使用说明')
  panel.append(terms(data, termsPanel))
}
function languageAudit(version: CreatorVersion) {
  const { locales } = version.manifest
  const result = node('details', '', 'lab-box')
  result.append(node('summary', '语言检查 · 中 / 英 / 日'))
  const known = { ...locales?.ja?.ui, ...locales?.en?.ui, ...locales?.['zh-CN']?.ui }
  const placeholders = (s: string) => (s.match(/\{[\w.-]+\}/g) ?? []).sort().join('|')
  const keys = new Set(Object.values(locales ?? {}).flatMap((x) => Object.keys(x.ui ?? {})))
  for (const lang of ['zh-CN', 'en', 'ja'] as const) {
    const entry = locales?.[lang]
    const missing = [...keys].filter((k) => !entry?.ui?.[k]?.trim())
    const changed = [...keys].filter(
      (k) => known[k] && entry?.ui?.[k] && placeholders(known[k]) !== placeholders(entry.ui[k]),
    )
    result.append(
      node(
        'p',
        lang +
          ' · ' +
          (!entry
            ? '无独立译文，使用回退'
            : !keys.size
              ? '未声明界面翻译'
              : [
                  missing.length ? '缺少 ' + missing.slice(0, 8).join('、') : '',
                  changed.length ? '占位符有差异 ' + changed.slice(0, 8).join('、') : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || '已声明的键和占位符一致'),
      ),
    )
  }
  return result
}
export async function labPanel(project: CreatorProject, version: CreatorVersion) {
  const base = 'creator/games/' + project.id + '/' + version.snapshot
  const data = await request<Details>(base + '/lab')
  const refresh = () => labPanel(project, version)
  open('联测与媒体 · v' + version.number)
  const invitation = node('section', '', 'lab-box')
  invitation.append(
    node('h3', '邀请好友试玩'),
    node('small', '需要通过试跑。分享仅限本版本，联测存档、成绩和房间均独立。'),
  )
  const active = data.links.find((x) => x.active)
  if (active) {
    invitation.append(
      node('p', '有效至 ' + new Date(active.expires).toLocaleString()),
      button(
        '撤销联测链接',
        () =>
          run(async () => {
            await request(base + '/playtests', { action: 'revoke', hash: active.hash })
            await refresh()
          }),
        'lab-revoke',
      ),
    )
  } else if (data.accepted) {
    const hours = node('select')
    for (const n of [1, 6, 24]) hours.append(new Option(n + ' 小时', String(n)))
    invitation.append(
      field('有效期', hours),
      button(
        '生成联测链接',
        () =>
          run(async () => {
            const info = await request<{ url: string }>(base + '/playtests', {
              action: 'create',
              hours: Number(hours.value),
            })
            await refresh()
            const link = node('input', '', 'lab-url')
            link.readOnly = true
            link.value = info.url
            const wrapper = node('div', '', 'lab-box')
            wrapper.append(
              field('仅此次显示，请妥善保存', link),
              button('复制链接', async () => {
                try {
                  await navigator.clipboard.writeText(link.value)
                  notify('已复制')
                } catch {
                  link.select()
                  notify('请手动复制')
                }
              }),
            )
            panel.prepend(wrapper)
            link.focus()
            link.select()
          }),
        'primary lab-create',
      ),
    )
  }
  invitation.append(node('strong', '最近反馈 · ' + data.notes.length))
  for (const item of data.notes)
    invitation.append(node('p', new Date(item.created).toLocaleString() + ' · ' + item.note))
  panel.append(invitation, languageAudit(version))
  const history = node('section', '', 'lab-box')
  history.append(
    node('h3', '回滚影响预览'),
    node('p', '当前推荐版 ' + (data.live ? 'v' + data.live : '无') + ' → 目标 v' + version.number),
    node(
      'small',
      data.canRollback
        ? '此版曾通过推荐，可由运营复核。不会回退玩家存档，须验证新旧数据兼容。'
        : '此版暂无可执行的推荐回滚。',
    ),
    button('独立试玩此版', () =>
      run(async () => {
        const result = await request<{ url: string }>(base + '/preview', {})
        preview(version, result.url, 'creator-preview.' + version.snapshot)
      }),
    ),
  )
  panel.append(history)
  if (data.accepted) {
    const videos = node('section', '', 'lab-box')
    videos.append(
      node('h3', '独立预告片'),
      node('small', '每款作品横、竖各一份，每份最多 4 MiB。替换后旧视频立即停止展示，新视频需要重审。'),
    )
    for (const slot of ['wide', 'tall']) {
      const existing = data.clips.find((c) => c.slot === slot)
      const file = node('input')
      file.type = 'file'
      file.accept = 'video/mp4,video/webm'
      const title = slot === 'wide' ? '横版' : '竖版'
      videos.append(field(title + ' · MP4 / WebM', file))
      if (existing)
        videos.append(
          node(
            'span',
            (existing.snapshot === version.snapshot ? '本版' : '其他版本') +
              ' · ' +
              { accepted: '已审核', pending: '待审核', returned: '已退回' }[existing.status] +
              ' · ' +
              existing.note,
          ),
        )
      videos.append(
        button((existing ? '替换' : '上传') + title, () =>
          run(async () => {
            const video = file.files?.[0]
            if (!video || video.size > 4194304) throw Error('请选择不超过 4 MiB 的视频')
            await request(base + '/video?slot=' + slot + '&previous=' + (existing?.clip ?? ''), video)
            await refresh()
          }),
        ),
      )
      if (existing?.snapshot === version.snapshot)
        videos.append(
          button('撤下' + title, () =>
            run(async () => {
              await request(base + '/remove-video', { clip: existing.clip })
              await refresh()
            }),
          ),
        )
    }
    panel.append(videos)
  }
  panel.append(terms(data, refresh))
}
export async function invitePage(token: string) {
  if (!/^[a-f0-9-]{36}$/.test(token)) throw Error('无效邀请')
  const fetchTest = () => request<Test>('creator/playtest/info/' + token)
  const first = await fetchTest()
  const card = node('article', '', 'card lab-box lab-invite')
  const title = first.version.manifest.title
  card.append(
    node('b', 'FLIPPLAY  /  好友联测', 'lab-label'),
    node('h1', title),
    node('p', first.version.manifest.hint),
    node(
      'small',
      '联测 v' +
        first.version.number +
        ' · ' +
        new Date(first.expires).toLocaleString() +
        ' 到期。进度仅在本标签页保留，成绩不会计入正式账号。',
    ),
  )
  const realtime = first.version.manifest.multiplayer?.template === 'comet-v1'
  card.append(
    button(
      realtime ? '登录玩家站进入联测房' : '开始联测',
      () =>
        run(async () => {
          const data = await fetchTest()
          if (realtime) {
            location.assign(data.playerOrigin + '/?playtest=' + token)
            return
          }
          preview(data.version, data.url, 'playtest.' + token)
        }),
      'primary lab-start',
    ),
  )
  const note = node('textarea')
  note.rows = 4
  note.maxLength = 300
  const ticket = newRequestId()
  const send = button(
    '提交试玩反馈',
    () =>
      run(async () => {
        await request('creator/playtest/feedback/' + token, { ticket, note: note.value })
        send.disabled = note.disabled = true
        send.textContent = '反馈已送达'
      }),
    'lab-send',
  )
  card.append(field('反馈给作者 · 请勿填写个人信息', note), send)
  workspace.replaceChildren(card)
}
