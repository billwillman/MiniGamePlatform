import { initLanguage, msg, testLogin } from '@mini/web-shared'
import type { Identity, LoginChallenge, UserProfile } from '@mini/contracts'
import { button, field, get, identity, node, request, run, workspace } from './ui'
import { dashboard } from './projects'
import './style.css'

initLanguage('#logout')
const logout = get('#logout'),
  account = get('#account')
function login(existingEmail?: string) {
  const layout = node('section', '', 'onboarding')
  const lead = node('div', '', 'lead')
  lead.append(
    node('strong', 'FLIPPLAY  /  STUDIO'),
    node('h1', msg('发布你的小游戏')),
    node('p', msg('在隔离环境中试玩新版本。准备好后，发布到社区，或申请进入推荐。')),
  )
  if (import.meta.env.VITE_IP_STAGING === '1') {
    layout.append(
      lead,
      testLogin(
        'creator',
        async (action, data) => {
          const result = await request<Identity>('player/' + action, data)
          await run(() => render(result))
        },
        existingEmail,
      ),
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
async function profile() {
  const data = await request<UserProfile>('player/profile')
  if (data.creator === 'active') return dashboard()
  const card = node('section', '', 'card application')
  const pending = data.creator === 'pending',
    suspended = data.creator === 'suspended'
  card.append(
    node('strong', 'FLIPPLAY  /  STUDIO'),
    node(
      'h1',
      pending ? msg('申请审核中') : suspended ? msg('创作者权限已暂停') : msg('开通创作者中心'),
    ),
  )
  if (pending || suspended)
    card.append(
      node(
        'p',
        pending ? msg('运营审核通过后，可在这里管理和发布作品。') : msg('请联系平台运营核实账号状态。'),
      ),
    )
  else {
    const reason = node('input')
    reason.maxLength = 240
    reason.placeholder = msg('例如，准备发布一款物理解谜小游戏')
    if (data.creator === 'rejected')
      card.append(node('p', msg('上次申请未通过，可补充说明后重新提交。')))
    card.append(
      field(msg('简单介绍你准备发布的作品'), reason),
      button(
        msg('申请开通'),
        () =>
          run(async () => {
            await request('player/creator/apply', { reason: reason.value })
            await profile()
          }),
        'primary',
      ),
    )
  }
  card.append(button(msg('刷新状态'), () => run(profile)))
  workspace.replaceChildren(card)
}
async function render(data: Identity) {
  identity(data.player?.id ?? '')
  logout.hidden = !data.player
  account.textContent = data.player?.name ?? ''
  if (!data.player) return login()
  if (import.meta.env.VITE_IP_STAGING === '1' && data.needsTestPassword) return login(data.player.email)
  workspace.replaceChildren(
    node('p', msg('正在读取创作者资料…')),
    button(msg('重新加载'), () => run(profile)),
  )
  await profile()
}
logout.onclick = () =>
  run(async () => {
    await request('player/logout', {})
    await render({ player: null, favorites: [] })
  })
const invite = import.meta.env.VITE_P50 === '1' && new URLSearchParams(location.search).get('playtest')
if (invite)
  void run(async () => {
    logout.hidden = true
    await (await import('./creator-lab')).invitePage(invite)
  })
else void run(async () => render(await request<Identity>('player/me')))
