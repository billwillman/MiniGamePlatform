import { requestId as newRequestId } from '@mini/web-shared'
import type { CreatorVersion } from '@mini/contracts'
import { button, field, node, request, run, workspace } from '../src/ui'
import { preview } from '../src/preview'
import '../src/style.css'
import '../src/creator-lab.css'

type Test = { version: CreatorVersion; url: string; expires: string; playerOrigin: string }

async function invitePage(token: string) {
  if (!/^[a-f0-9-]{36}$/.test(token)) throw Error('无效邀请')
  const fetchTest = () => request<Test>('channels/playtest/info/' + token)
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
        await request('channels/playtest/feedback/' + token, { ticket, note: note.value })
        send.disabled = note.disabled = true
        send.textContent = '反馈已送达'
      }),
    'lab-send',
  )
  card.append(field('反馈给作者 · 请勿填写个人信息', note), send)
  workspace.replaceChildren(card)
}

workspace.replaceChildren()
void run(() => invitePage(new URLSearchParams(location.search).get('playtest') ?? ''))
