import { msg, say } from '@mini/web-shared'
import { maxArchive, type Decision, type Project, type Version } from '@mini/contracts'
import { gameRoot } from '@mini/web-shared'
import {
  challengeAvailable,
  api,
  decide,
  library,
  player,
  setKey,
  signOut,
  unlocked,
  upload,
  operationsAvailable,
  monitored,
  lab,
} from './api'
import { showPreview } from './preview'
import { review, channelSummary } from './review'
import { showOperations } from './operations'
import { resetCreatorQueue } from './accounts'
import { $, actions, body, button, close, el, feedback, icon, notify, open, size, submit } from './ui'

let projects: Project[] = [],
  selected = '',
  filter = 'all',
  requestId = 0
const query = $<HTMLInputElement>('#query')
const filters = document.querySelectorAll<HTMLButtonElement>('[data-kind]')
const staging = import.meta.env.VITE_IP_STAGING === '1'
const welcome = import.meta.env.VITE_P50 === '1' ? loginWelcome() : null
function loginWelcome() {
  const banner = el('section', 'admin-access')
  const intro = el('div')
  intro.append(
    el('strong', '', say('管理后台', 'Admin console')),
    el(
      'p',
      '',
      staging
        ? say(
            '使用管理员账号 admin 登录，无需注册或申请权限。',
            'Sign in as admin. No registration or application required.',
          )
        : say('请使用授权的管理密钥登录。', 'Sign in with an authorized operator key.'),
    ),
  )
  const review = button(say('审核创作者申请', 'Review creators'), () =>
    login(() => {
      resetCreatorQueue()
      showOperations('creators')
    }),
  )
  const controls = el('div')
  controls.append(
    review,
    button(say('管理登录', 'Sign in'), () => login(), 'primary'),
  )
  banner.append(intro, controls)
  $('main').prepend(banner)
  banner.hidden = unlocked()
  return banner
}
$<HTMLAnchorElement>('#player').href = player
const current = (p: Project) => p.versions.find((v) => v.snapshot === p.live)
const pendingCount = (p: Project) =>
  p.channels
    ? Number(!!(p.channels.pending || p.channels.appeal))
    : p.versions.filter((v) => !v.approved).length
const hasDraft = (p: Project) => pendingCount(p) > 0
const status = (p: Project) =>
  p.live ? 'live' : p.channels?.blocked || p.versions.some((v) => v.approved) ? 'off' : 'draft'
const label = { live: msg('已上线'), draft: msg('待审核'), off: msg('已下架'), past: msg('历史版本') }
const stamp = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
function badge(kind: keyof typeof label) {
  return el('span', 'badge ' + kind, label[kind])
}
function projectBadge(p: Project) {
  const result = badge(status(p))
  if (p.channels) {
    const c = p.channels
    result.textContent = c.blocked
      ? msg('已下架')
      : c.appeal
        ? say('待复核', 'Appeal')
        : c.pending
          ? msg('待审核')
          : p.live
            ? msg('推荐版')
            : c.community
              ? msg('社区版')
              : msg('草稿')
  }
  return result
}
function cover(p: Project) {
  if (!p.live) return icon('box')
  const img = el('img')
  img.alt = ''
  img.src = gameRoot(p.id, p.live, 1) + 'cover.png'
  return img
}
function render() {
  showOperations()
  if (welcome) {
    welcome.hidden = unlocked()
    $('.heading').hidden = $('.layout').hidden = !unlocked()
  }
  const live = projects.filter((p) => p.live).length
  $('#summary').textContent = unlocked()
    ? live +
      msg(' 款已上线 · ') +
      projects.reduce((n, p) => n + pendingCount(p), 0) +
      msg(' 个版本待审核')
    : live + msg(' 款已上线 · 只读模式')
  $('#lock').replaceChildren(
    icon(unlocked() ? 'unlock' : 'lock'),
    el(
      'span',
      '',
      staging
        ? unlocked()
          ? say('退出登录', 'Sign out')
          : say('登录', 'Sign in')
        : unlocked()
          ? msg('锁定管理')
          : msg('解锁管理'),
    ),
  )
  $('#filters').hidden = !unlocked()
  filters.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === filter)))
  const term = query.value.trim().toLowerCase()
  const items = projects.filter(
    (p) =>
      (filter === 'all' || (filter === 'draft' ? hasDraft(p) : status(p) === filter)) &&
      (p.id.includes(term) || p.versions.some((v) => v.manifest.title.toLowerCase().includes(term))),
  )
  const list = $('#games'),
    details = $('#details')
  list.replaceChildren()
  details.replaceChildren()
  if (welcome && !unlocked()) return
  const project = items.find((p) => p.id === selected) || items[0]
  if (!project) {
    list.append(el('p', 'empty', msg('没有匹配的游戏')))
    details.append(
      el(
        'div',
        'panel empty',
        projects.length
          ? msg('试试其他关键词或筛选条件')
          : import.meta.env.VITE_P50 === '1'
            ? say(
                '暂无游戏，创作者提交作品后会显示在这里',
                'Games submitted by creators will appear here.',
              )
            : msg('暂无游戏，上传 ZIP 开始发布'),
      ),
    )
    return
  }
  selected = project.id
  for (const p of items) {
    const v = current(p) ?? p.versions[0]
    const card = button(
      '',
      () => {
        selected = p.id
        render()
      },
      'game',
    )
    card.setAttribute('aria-current', String(p === project))
    const thumb = el('div', 'thumb'),
      text = el('div', 'meta')
    thumb.append(cover(p))
    text.append(el('strong', '', v.manifest.title), el('code', '', p.id))
    card.append(thumb, text, projectBadge(p), icon('chevron'))
    list.append(card)
  }
  // Keep the selected card in view without moving the page or stealing input focus.
  const active = list.querySelector<HTMLElement>('[aria-current=true]')!
  const item = active.getBoundingClientRect(),
    bounds = list.getBoundingClientRect()
  if (item.left < bounds.left) list.scrollLeft += item.left - bounds.left
  else if (item.right > bounds.right) list.scrollLeft += item.right - bounds.right
  if (item.top < bounds.top) list.scrollTop += item.top - bounds.top
  else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom
  const game = current(project) ?? project.versions[0]
  const hero = el('div', 'hero')
  const intro = el('div', 'intro')
  const name = el('div', 'name')
  name.append(
    projectBadge(project),
    el('span', '', 'v' + game.number),
    el('span', '', game.manifest.genre),
  )
  const title = el('h2', '', game.manifest.title)
  intro.append(name, title, el('p', '', project.channels ? channelSummary(project) : game.manifest.hint))
  const start = button(msg('预览'), () => showPreview(game), 'preview')
  start.prepend(icon('play'))
  hero.append(cover(project), intro, start)
  const history = el('div', 'history panel')
  const head = el('div', 'history-top')
  head.append(
    icon('history'),
    el('h3', '', msg('版本记录')),
    el('span', 'count', String(project.versions.length)),
  )
  if (!unlocked()) head.append(button(msg('解锁查看全部'), () => login(), 'text'))
  else if (project.live && !project.channels)
    head.append(button(msg('下架游戏'), () => confirm(project, game, 'unpublish'), 'text danger'))
  history.append(head)
  const rows = el('div', 'rows')
  const titles = el('div', 'row titles')
  for (const t of [msg('版本'), msg('上传时间'), msg('包大小'), msg('状态'), msg('操作')])
    titles.append(el('span', '', t))
  rows.append(titles)
  for (const v of project.versions) {
    const row = el('div', 'row')
    const kind = v.snapshot === project.live ? 'live' : v.approved ? 'past' : 'draft'
    const number = el('strong', '', 'v' + v.number)
    number.title = v.snapshot
    const controls = el('div', 'controls')
    controls.append(button(msg('预览'), () => showPreview(v), 'text'))
    if (project.channels) {
      controls.append(
        button(
          project.channels.appeal === v.snapshot
            ? say('复核申诉', 'Review appeal')
            : project.channels.pending === v.snapshot
              ? msg('审核')
              : msg('管理'),
          () => review(project, v, refresh),
          'text accent',
        ),
      )
    } else if (kind !== 'live') {
      const rollback = v.approved && !!project.live
      controls.append(
        button(
          rollback ? msg('回滚') : v.approved ? msg('重新上架') : msg('审核发布'),
          () => confirm(project, v, rollback ? 'rollback' : 'publish'),
          'text accent',
        ),
      )
    }
    const state = badge(kind)
    if (project.channels)
      state.textContent = project.channels.blocked
        ? msg('已下架')
        : project.channels.pending === v.snapshot
          ? msg('待审核')
          : project.live === v.snapshot
            ? msg('推荐版')
            : project.channels.community === v.snapshot
              ? msg('社区版')
              : v.approved
                ? msg('历史版')
                : msg('草稿')
    row.append(
      number,
      el('time', '', stamp.format(new Date(v.created))),
      el('span', 'bytes', size(v.bytes)),
      state,
      controls,
    )
    rows.append(row)
  }
  history.append(rows)
  details.append(hero, history)
}
async function refresh(id?: string) {
  const request = ++requestId
  $('#error').hidden = true
  try {
    const data = await library()
    if (request !== requestId) return
    projects = data
    if (id) {
      selected = id
      filter = 'all'
      query.value = ''
    }
    render()
  } catch (e) {
    if (request !== requestId) return
    $('#error').hidden = false
    $('#error').textContent = (e as Error).message
    render()
  }
}
function pick(label: string, accept: string, change: (file: File) => void) {
  const area = el('label', 'picker'),
    input = el('input')
  input.type = 'file'
  input.accept = accept
  input.onchange = () => {
    if (input.files?.[0]) change(input.files[0])
  }
  area.ondragover = (e) => {
    e.preventDefault()
    area.classList.add('over')
  }
  area.ondragleave = () => area.classList.remove('over')
  area.ondrop = (e) => {
    e.preventDefault()
    area.classList.remove('over')
    const file = e.dataTransfer?.files[0]
    if (file) change(file)
  }
  area.append(input, icon('upload'), el('strong', '', label), el('small', '', msg('点击选择或拖放文件')))
  return area
}
function login(after?: () => void) {
  open(staging ? say('管理登录', 'Admin sign-in') : msg('解锁管理'))
  const field = el('input', 'key')
  field.type = 'password'
  field.placeholder = staging ? say('输入管理员密码', 'Enter admin password') : msg('也可以粘贴管理密钥')
  field.setAttribute(
    'aria-label',
    staging ? say('管理员密码', 'Admin password') : say('管理密钥', 'Operator key'),
  )
  field.autocomplete = staging ? 'current-password' : 'off'
  const enter = () =>
    submit(async () => {
      let value = field.value.trim()
      if (staging) {
        if (!value) throw Error(say('请输入管理员密码', 'Enter admin password'))
        const password = field.value
        field.value = ''
        value = (await api<{ token: string }>('/login', { username: 'admin', password })).token
      } else if (!/^[a-f0-9]{64}$/.test(value)) throw Error(msg('请选择正确的 operator.key 文件'))
      setKey(value)
      field.value = ''
      try {
        projects = await library()
      } catch (e) {
        setKey('')
        throw e
      }
      requestId++
      $('#error').hidden = true
      render()
      close()
      after?.()
    })
  field.onkeydown = (e) => {
    if (e.key === 'Enter') void enter()
  }
  const keyFile = pick(msg('选择 operator.key'), '.key', async (file) => {
    if (file.size > 128) {
      feedback.textContent = msg('请选择正确的密钥文件')
      return
    }
    field.value = await file.text()
    if (field.isConnected) void enter()
  })
  actions.append(
    button(msg('取消'), close),
    button(staging ? say('登录', 'Sign in') : msg('解锁'), enter, 'primary'),
  )
  if (staging) {
    const username = el('input', 'key')
    username.value = 'admin'
    username.readOnly = true
    username.autocomplete = 'username'
    username.setAttribute('aria-label', say('管理员账号', 'Admin username'))
    body.append(
      username,
      field,
      el(
        'small',
        '',
        say('HTTP 内测环境，仅限可信网络。', 'HTTP test environment. Use a trusted network only.'),
      ),
    )
    field.focus()
    return
  }
  body.append(
    ...(import.meta.env.VITE_PLAYER_ORIGIN
      ? [el('p', '', msg('请使用预发布环境的管理密钥。'))]
      : [
          el('p', '', msg('打开本机首次启动时生成的密钥文件。默认位置为')),
          el(
            'code',
            'path',
            '%LOCALAPPDATA%\\MiniGamePlatform\\' +
              (monitored ? lab : operationsAvailable ? 'P2' : 'P1') +
              '\\operator.key',
          ),
        ]),
    keyFile,
    field,
  )
  if (matchMedia('(pointer:fine)').matches) field.focus()
}
function uploadDialog() {
  open(msg('上传游戏包'))
  let file: File | undefined
  const zone = pick(msg('选择 ZIP 游戏包'), '.zip', (f) => {
    file = f
    zone.querySelector('strong')!.textContent = f.name
    zone.querySelector('small')!.textContent = size(f.size)
    feedback.textContent =
      f.size > maxArchive
        ? msg('ZIP 不能超过 32 MiB')
        : !f.name.toLowerCase().endsWith('.zip')
          ? msg('请选择 ZIP 文件')
          : ''
    send.disabled = !!feedback.textContent
  })
  const send = button(
    msg('上传并校验'),
    () =>
      submit(async () => {
        if (!file) return
        send.textContent = msg('正在校验…')
        try {
          const result = await upload(file)
          close()
          await refresh(result.id)
          notify(
            result.duplicate
              ? msg('相同内容已存在 · v') + result.number
              : 'v' + result.number + msg(' 校验通过，请预览后审核发布'),
          )
        } finally {
          send.textContent = msg('上传并校验')
        }
      }),
    'primary',
  )
  send.disabled = true
  body.append(
    zone,
    el(
      'p',
      '',
      msg(
        '根目录需包含 index.html、game.json 和 cover.png。相同游戏 ID 会新增版本，不影响当前线上内容。',
      ),
    ),
    el('p', 'muted', msg('压缩与解压各限 32 MiB · 单文件 8 MiB · 最多 500 个条目')),
  )
  actions.append(button(msg('取消'), close), send)
}
function confirm(p: Project, v: Version, action: Decision['action']) {
  const title = {
    publish: v.approved ? msg('重新上架') : msg('审核发布'),
    rollback: msg('回滚'),
    unpublish: msg('下架游戏'),
  }[action]
  open(title)
  body.append(
    el('h3', '', v.manifest.title + ' · v' + v.number),
    el(
      'p',
      'muted',
      action === 'unpublish'
        ? msg('玩家将无法再从游戏库加载该游戏，版本记录保留。')
        : msg('确认后，新打开的玩家页面将加载此版本。'),
    ),
  )
  const rules = v.manifest.challenge
  if (challengeAvailable && rules) {
    const effect =
      action === 'unpublish'
        ? msg('下架后停止接收此版本的成绩。')
        : v.approved
          ? msg('恢复此版本原有的榜单。')
          : msg('此版本单独排名，请核对时长与分数上限。')
    body.append(
      el(
        'p',
        'muted',
        msg('限时挑战 · ') +
          rules.durationMs / 1000 +
          msg(' 秒 · 满分 ') +
          rules.maxScore +
          '。' +
          effect,
      ),
    )
  }
  const accept = button(
    msg('确认') + title,
    () =>
      submit(async () => {
        await decide(p.id, {
          action,
          revision: p.revision,
          snapshot: v.snapshot,
          reviewed: action === 'publish',
        })
        close()
        await refresh(p.id)
        notify(title + msg('成功'))
      }),
    action === 'unpublish' ? 'destructive' : 'primary',
  )
  if (action === 'publish') {
    const label = el('label', 'review'),
      check = el('input')
    check.type = 'checkbox'
    accept.disabled = true
    check.onchange = () => (accept.disabled = !check.checked)
    label.append(check, msg('我已预览并确认此版本可以上线'))
    body.append(label)
  }
  actions.append(button(msg('取消'), close), accept)
}
query.oninput = render
$('#reload').onclick = () => refresh()
filters.forEach(
  (b) =>
    (b.onclick = () => {
      filter = b.dataset.kind!
      render()
    }),
)
function signedOut() {
  projects = []
  filter = 'all'
  render()
  void refresh()
}
if (welcome)
  window.addEventListener('admin-expired', () => {
    signedOut()
    notify(say('登录已过期，请重新登录', 'Session expired. Please sign in again.'))
  })
$('#lock').onclick = () => {
  if (!unlocked()) return login()
  void signOut().catch(() =>
    notify(say('本机已退出，服务端未确认，请检查网络', 'Signed out locally. Server did not confirm.')),
  )
  signedOut()
}
if (import.meta.env.VITE_P50 === '1') $('#upload').remove()
else $('#upload').onclick = () => (unlocked() ? uploadDialog() : login(uploadDialog))
void refresh()
