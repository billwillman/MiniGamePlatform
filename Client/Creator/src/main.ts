import { initLanguage, msg, say, testLogin } from '@mini/web-shared'
import type { Identity, LoginChallenge } from '@mini/contracts'
import { button, close, field, get, identity, node, request, run, workspace } from './ui'
import './style.css'

initLanguage('#logout')
const logout = get('#logout'),
  account = get('#account')
function login() {
  const layout = node('section', '', 'onboarding')
  const lead = node('div', '', 'lead')
  lead.append(
    node('strong', 'FLIPPLAY  /  STUDIO'),
    node('h1', msg('创作者中心')),
    node(
      'p',
      say(
        '仅限审核通过的创作者登录。首次申请请前往玩家站，在个人主页选择「申请成为创作者」。',
        'Only approved creators can sign in. Apply from your profile on the player site.',
      ),
    ),
  )
  const player = node('a', say('前往玩家站 →', 'Go to player site →'))
  player.href = '/player'
  lead.append(player)
  if (import.meta.env.VITE_IP_STAGING === '1') {
    layout.append(
      lead,
      testLogin('creator', async (action, data) => {
        const result = await request<Identity>('player/' + action, data)
        await run(() => render(result))
      }),
    )
    workspace.replaceChildren(layout)
    return
  }
  const card = node('form', '', 'card')
  const email = node('input')
  email.type = 'email'
  email.required = true
  email.autocomplete = 'email'
  email.placeholder = 'name@example.com'
  const code = node('input')
  code.type = 'text'
  code.inputMode = 'numeric'
  code.autocomplete = 'one-time-code'
  code.maxLength = 6
  code.placeholder = msg('6 位验证码')
  const hint = node('small')
  const send = node('button', msg('获取验证码'), 'primary')
  let challenge: LoginChallenge | undefined
  const reset = button(msg('更换邮箱'), login)
  const verify = field(msg('验证码'), code)
  verify.hidden = reset.hidden = true
  card.append(node('h2', msg('邮箱登录')), field(msg('邮箱'), email), verify, hint, send, reset)
  card.onsubmit = (e) => {
    e.preventDefault()
    void run(async () => {
      if (!challenge) {
        challenge = await request<LoginChallenge>('player/code', { email: email.value.trim() })
        email.readOnly = true
        code.required = true
        code.pattern = '[0-9]{6}'
        verify.hidden = reset.hidden = false
        hint.textContent = challenge.file
          ? msg('本地验证码文件 · mail/') + challenge.file
          : msg('验证码已发到邮箱，5 分钟内有效')
        send.textContent = msg('登录')
        setTimeout(() => code.focus(), 0)
        return
      }
      const result = await request<Identity>('player/login', {
        id: challenge.id,
        code: code.value.trim(),
      })
      await render(result)
    })
  }
  layout.append(lead, card)
  workspace.replaceChildren(layout)
}
async function render(data: Identity) {
  identity(data.player?.id ?? '')
  logout.hidden = !data.player
  account.textContent = data.player?.name ?? ''
  if (!data.player) return login()
  workspace.replaceChildren(node('p', msg('正在读取创作者资料…')))
  const { dashboard } = await import('./projects')
  await dashboard()
}
const signedOut = () => {
  close()
  void render({ player: null, favorites: [] })
}
logout.onclick = () =>
  run(async () => {
    await request('player/logout', {})
    signedOut()
  })
window.addEventListener('creator-session-ended', signedOut)
document.addEventListener('visibilitychange', () => {
  if (document.hidden || logout.hidden) return
  void request<Identity>('player/me')
    .then((data) => {
      if (!data.player) signedOut()
    })
    .catch(() => {})
})
void run(async () => render(await request<Identity>('player/me')))
