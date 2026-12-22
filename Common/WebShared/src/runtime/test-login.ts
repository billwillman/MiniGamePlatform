import { say } from '../i18n/locale'

type Action = 'login' | 'register' | 'setup'

// Only used in the IP staging build. An existing session may set its first password once.
export function testLogin(
  site: 'player' | 'creator',
  send: (action: Action, credentials: { email: string; password: string }) => Promise<void>,
  existingEmail?: string,
) {
  const form = document.createElement('form')
  const player = site === 'player'
  form.className = player ? 'social-test-login' : 'card'
  form.method = 'post'
  const title = document.createElement('h2')
  title.textContent = existingEmail
    ? say('设置内测密码', 'Set test password')
    : say('创作者登录', 'Creator sign-in')
  if (!player) form.append(title)
  const hint = document.createElement('small')
  hint.textContent = say(
    '电脑和手机可用同一账号。HTTP 内测请使用虚构邮箱和专用密码。',
    'Use one account on desktop and mobile. Use a fictional email and a test-only password over HTTP.',
  )
  form.append(hint)
  function field(text: string, type: 'email' | 'password') {
    const label = document.createElement('label')
    label.textContent = text
    const input = document.createElement('input')
    input.type = type
    input.required = true
    input.maxLength = type === 'email' ? 254 : 128
    if (type === 'password') input.minLength = 12
    label.append(input)
    form.append(label)
    return input
  }
  const email = field(say('邮箱', 'Email'), 'email')
  email.autocomplete = 'username'
  email.placeholder = 'player@example.test'
  email.readOnly = !!existingEmail
  email.value = existingEmail ?? ''
  const password = field(say('内测密码', 'Test password'), 'password')
  password.placeholder = say('12 至 128 个字符', '12–128 characters')
  const confirm = field(say('确认密码', 'Confirm password'), 'password')
  confirm.autocomplete = 'new-password'
  const error = document.createElement('small')
  error.setAttribute('role', 'alert')
  const submit = document.createElement('button')
  submit.className = player ? 'social-primary' : 'primary'
  submit.type = 'submit'
  const toggle = document.createElement('button')
  toggle.className = player ? 'social-secondary' : ''
  toggle.type = 'button'
  form.append(error, submit)
  if (player && !existingEmail) form.append(toggle)
  let mode: Action = existingEmail ? 'setup' : 'login'
  function refresh() {
    const login = mode === 'login'
    confirm.disabled = confirm.parentElement!.hidden = login
    password.autocomplete = login ? 'current-password' : 'new-password'
    password.value = confirm.value = error.textContent = ''
    error.hidden = true
    submit.textContent = login
      ? say('登录', 'Sign in')
      : mode === 'setup'
        ? say('保存内测密码', 'Save test password')
        : say('注册并登录', 'Create account and sign in')
    toggle.textContent = login
      ? say('注册内测账号', 'Create test account')
      : say('已有账号，去登录', 'Back to sign in')
  }
  toggle.onclick = () => {
    mode = mode === 'login' ? 'register' : 'login'
    refresh()
    if (!email.value) email.focus()
    else password.focus()
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    if (submit.disabled) return
    submit.disabled = toggle.disabled = true
    error.hidden = true
    try {
      if (mode !== 'login' && password.value !== confirm.value)
        throw Error(say('两次输入的密码不一致', 'Passwords do not match'))
      await send(mode, { email: email.value.trim(), password: password.value })
      password.value = confirm.value = ''
    } catch (e) {
      error.textContent = (e as Error).message
      error.hidden = false
      error.scrollIntoView({ block: 'nearest' })
    } finally {
      submit.disabled = toggle.disabled = false
    }
  }
  refresh()
  return form
}
