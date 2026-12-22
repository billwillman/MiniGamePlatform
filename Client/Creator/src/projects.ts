import { enginePanel } from './optimization'
import { labPanel, termsPanel } from './creator-lab'
import { checks, insights } from './studio'
import { contentFields, feedback } from './product'
import { msg, say } from '@mini/web-shared'
import {
  maxArchive,
  type ChannelAction,
  type CreatorProject,
  type CreatorVersion,
  type GameMetadata,
  type VersionDiff,
} from '@mini/contracts'
import { actions, button, close, field, node, notify, open, panel, request, run, workspace } from './ui'
import { preview } from './preview'
import { gameRoot } from '@mini/web-shared'

type Index = {
  games: { id: string; title: string; rank?: number }[]
  next: string | null
  playerOrigin: string
}
const product = import.meta.env.VITE_P39 === '1'
const ranks = new Map<string, number>()
let ranked = product
type Preview = { url: string; media: string[] }
const api = 'creator/games'
const details = node('section', '', 'details')
const menu = node('aside', '', 'menu')
let origin = '',
  selected = ''
const bytes = (n: number) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB'

export async function dashboard() {
  selected = ''
  const head = node('div', '', 'bar title')
  const layout = node('div', '', 'layout')
  head.append(
    node('h1', msg('我的作品'), 'grow'),
    button(msg('刷新'), () => run(dashboard)),
    button(msg('上传 ZIP'), upload, 'primary'),
  )
  if (import.meta.env.VITE_P50 === '1') head.append(button('额度与说明', () => run(termsPanel)))
  layout.append(menu, details)
  if (product) {
    const sort = node('select')
    sort.append(new Option(say('作者排序', 'Creator order'), 'rank'), new Option('ID', 'id'))
    sort.value = ranked ? 'rank' : 'id'
    sort.setAttribute('aria-label', say('作品排序', 'Sort works'))
    sort.onchange = () =>
      run(async () => {
        ranked = sort.value === 'rank'
        await loadIndex()
      })
    const box = node('div', '', 'rank-form')
    box.append(sort)
    head.append(box)
  }
  menu.replaceChildren()
  details.replaceChildren()
  workspace.replaceChildren(head, layout)
  await loadIndex()
}
async function loadIndex(after = '', focus = '') {
  const params = new URLSearchParams()
  if (ranked) params.set('sort', 'rank')
  if (after) params.set('after', after)
  const index = await request<Index>(api + (params.size ? '?' + params : ''))
  origin = index.playerOrigin
  if (!after) menu.replaceChildren()
  const items = index.games.map((g) => {
    ranks.set(g.id, g.rank ?? 0)
    const select = button('', () => run(() => show(g.id)), 'choice')
    select.dataset.id = g.id
    select.append(node('b', g.title), node('small', g.id))
    return select
  })
  menu.querySelector('.more')?.remove()
  menu.append(...items)
  if (index.next) menu.append(button(msg('更多作品'), () => run(() => loadIndex(index.next!)), 'more'))
  if (!after) {
    const id = focus || index.games[0]?.id
    if (id) await show(id)
    else {
      const empty = node('section', '', 'card empty')
      empty.append(
        node('strong', '01   /   START'),
        node('h2', msg('发布第一款游戏')),
        node(
          'p',
          import.meta.env.VITE_P50 === '1'
            ? '上传 Unity 或 Godot Web 导出 ZIP，系统将保留原包并自动优化。普通游戏请同时提供入口、清单和封面。'
            : msg(
                '将入口文件 index.html、发布清单 game.json 和封面 cover.png 放在 ZIP 根目录。上传校验通过后，会生成可预览的私有草稿。',
              ),
        ),
        button(msg('选择游戏包'), upload),
      )
      details.replaceChildren(empty)
    }
  }
}
function upload() {
  open(msg('上传游戏包'))
  const file = node('input')
  file.type = 'file'
  file.accept = '.zip,application/zip'
  const send = button(
    msg('上传并校验'),
    () =>
      run(async () => {
        const archive = file.files?.[0]
        const cap =
          import.meta.env.VITE_P50 === '1'
            ? (await request<{ mib: number }>('creator/terms')).mib * 1048576
            : maxArchive
        if (!archive || !archive.size || archive.size > cap)
          throw Error('请选择不超过 ' + cap / 1048576 + ' MiB 的 ZIP 文件')
        send.textContent = msg('正在校验…')
        try {
          const result = await request<{ id: string; number: number; duplicate: boolean }>(
            'creator/uploads',
            archive,
          )
          close()
          await loadIndex('', result.id)
          notify(
            'v' +
              result.number +
              (result.duplicate
                ? msg(' · 内容相同，已保留原版本')
                : msg(' · 校验通过，可编辑资料并预览')),
          )
        } finally {
          send.textContent = msg('上传并校验')
        }
      }),
    'primary',
  )
  send.disabled = true
  file.onchange = () => {
    send.disabled = !file.files?.length
  }
  if (import.meta.env.VITE_P50 === '1') {
    const intro = node('div', '', 'engine-intro')
    intro.append(
      node('b', 'Unity / Godot 自动优化'),
      node(
        'span',
        '上传单个 Web 导出目录的 ZIP。后台会拆分未压缩的 Wasm，压缩资源并试跑。通过后另存草稿，原包可下载。',
      ),
      node('small', '标准模板可自动补齐入口和清单。游戏需接入 FlipPlay SDK 才能通过试跑。'),
    )
    panel.append(intro)
  }
  panel.append(
    field(msg('ZIP 文件'), file),
    node(
      'p',
      import.meta.env.VITE_P50 === '1'
        ? '自定义模板和普通游戏请在根目录提供 index.html、game.json、cover.png。'
        : msg('根目录需包含 index.html、game.json 和 cover.png。同一作品 ID 会新增草稿版本。'),
    ),
    node(
      'small',
      import.meta.env.VITE_P50 === '1'
        ? '单个引擎 Wasm 上限 32 MiB，其余文件 8 MiB，最多 500 个条目。总量见「额度与说明」。可在版本页单独上传预告片。'
        : msg('压缩与解压各限 32 MiB，单文件 8 MiB，最多 500 个条目。封面和预告片请一并放入包内。'),
    ),
  )
  actions.append(send)
}
async function show(id: string, previous?: CreatorProject) {
  const data = await request<CreatorProject>(
    api + '/' + id + (previous ? '?before=' + previous.versions.at(-1)!.number : ''),
  )
  if (previous) {
    if (data.revision !== previous.revision) throw Error(msg('作品已更新，请刷新后继续'))
    data.versions = [...previous.versions, ...data.versions]
  }
  selected = id
  for (const entry of menu.querySelectorAll<HTMLElement>('.choice'))
    entry.setAttribute('aria-current', String(entry.dataset.id === selected))
  render(data)
}
function share(id: string, community: boolean) {
  const url = origin + (community ? '/p/' : '/g/') + id
  open(community ? msg('分享社区版') : msg('分享推荐版'))
  const field = node('input')
  field.readOnly = true
  field.value = url
  field.onclick = () => field.select()
  const link = node('a', msg('打开作品'))
  link.href = url
  link.target = '_blank'
  link.rel = 'noopener'
  if (import.meta.env.VITE_NEXT === '1') {
    const code = node('img', '', 'share-code')
    code.alt = say('扫码开玩', 'Scan to play')
    panel.append(code)
    void import('qrcode')
      .then((q) => q.toDataURL(url, { width: 360, margin: 3, errorCorrectionLevel: 'M' }))
      .then((src) => {
        code.src = src
      })
      .catch(() => code.remove())
    if (new URL(url).hostname === '127.0.0.1')
      panel.append(
        node(
          'small',
          say(
            '本地链接仅限本机，跨设备扫码需要可访问的站点。',
            'Loopback links only open on this device.',
          ),
        ),
      )
  }
  panel.append(field, link)
  actions.append(
    button(
      msg('复制链接'),
      () =>
        run(async () => {
          try {
            await navigator.clipboard.writeText(url)
            notify(msg('链接已复制'))
          } catch {
            notify(msg('请点选链接手动复制'))
          }
        }),
      'primary',
    ),
  )
}
const labels = {
  community: msg('发布社区版'),
  withdraw: msg('撤回社区版'),
  submit: msg('申请推荐'),
  cancel: msg('撤销申请'),
  metadata: msg('保存资料'),
}
type Action = Extract<ChannelAction, keyof typeof labels> | 'metadata'
async function save(p: CreatorProject, v: CreatorVersion, action: Action, metadata?: GameMetadata) {
  await request(api + '/' + p.id + '/decision', {
    revision: p.revision,
    snapshot: v.snapshot,
    action,
    metadata,
  })
  close()
  await show(p.id)
  notify(labels[action] + msg('成功'))
}
function confirm(p: CreatorProject, v: CreatorVersion, action: Exclude<Action, 'metadata'>) {
  open(labels[action] + ' · v' + v.number)
  const prompts = {
    community: msg('这个版本将通过社区链接公开，封面、预告片和说明随版本锁定。推荐版本保持不变。'),
    withdraw: msg('社区链接将停用，当前版本的推荐申请也会撤销。已获推荐的版本仍可访问。'),
    submit: msg('运营将审核这个快照。审核通过后，它将替换推荐版本。'),
    cancel: msg('撤销本次申请，已公开的版本继续保留。'),
  }
  panel.append(node('h3', v.manifest.title), node('p', prompts[action]))
  if (import.meta.env.VITE_NEXT === '1' && ['community', 'withdraw'].includes(action)) {
    const name = (s: string | null) =>
      s ? 'v' + (p.versions.find((x) => x.snapshot === s)?.number ?? s.slice(0, 8)) : '—'
    const impact = node('div', '', 'impact-list')
    impact.append(
      node(
        'b',
        say('社区链接', 'Community') +
          ' · ' +
          name(p.channels.community) +
          ' → ' +
          (action === 'withdraw' ? '—' : 'v' + v.number),
      ),
      node('small', say('推荐保持 ', 'Recommended remains ') + name(p.live)),
      node(
        'small',
        say(
          '旧版成绩与存档保留在原版本。愿望回链随当前社区版更新。',
          'Saves and scores stay with their version. Wish links follow the active community version.',
        ),
      ),
    )
    panel.append(impact)
  }
  actions.append(
    button(msg('取消'), close),
    button(msg('确认') + labels[action], () => run(() => save(p, v, action)), 'primary'),
  )
}
function edit(p: CreatorProject, v: CreatorVersion, { url, media }: Preview) {
  open(msg('版本资料 · v') + v.number)
  const locked = v.published || v.approved || p.channels.blocked
  const select = (pattern: RegExp, value: string, optional = false) => {
    const input = node('select')
    if (optional) input.append(new Option(msg('无预告片'), ''))
    for (const path of media.filter((path) => pattern.test(path))) input.append(new Option(path, path))
    input.value = value
    input.disabled = locked
    return input
  }
  const text = (value: string, max: number) => {
    const input = node('textarea')
    input.value = value
    input.maxLength = max
    input.readOnly = locked
    return input
  }
  const cover = select(/\.(png|jpg|jpeg|webp)$/i, v.metadata.cover)
  const trailer = select(/\.(mp4|webm)$/i, v.metadata.trailer, true)
  const description = text(v.metadata.description, 600)
  const notes = text(v.metadata.notes, 300)
  let extra: (() => Partial<GameMetadata>) | undefined
  const mediaBox = node('div', '', 'media'),
    image = node('img'),
    video = node('video')
  image.alt = msg('封面预览')
  video.controls = true
  video.playsInline = true
  video.preload = 'none'
  mediaBox.append(image, video)
  const update = () => {
    image.src = url + cover.value
    video.hidden = !trailer.value
    video.pause()
    if (trailer.value) video.src = url + trailer.value
    else video.removeAttribute('src')
  }
  update()
  cover.onchange = trailer.onchange = update
  panel.append(
    node(
      'small',
      locked
        ? msg('已锁定。上传新版本后可重新编辑。')
        : msg('封面和预告片从当前游戏包中选择，标题和类型来自 game.json。'),
    ),
    mediaBox,
    field(msg('封面图片'), cover),
    field(msg('预告片 · MP4 或 WebM'), trailer),
    field(msg('游戏简介'), description),
    field(msg('本次更新'), notes),
  )
  if (product) extra = contentFields(v.metadata, locked)
  if (!locked)
    actions.append(
      button(
        msg('保存资料'),
        () =>
          run(() =>
            save(p, v, 'metadata', {
              description: description.value,
              notes: notes.value,
              cover: cover.value,
              trailer: trailer.value,
              ...extra?.(),
            }),
          ),
        'primary',
      ),
    )
}
async function compare(p: CreatorProject, v: CreatorVersion) {
  const versions = p.versions.filter((x) => x !== v)
  const select = node('select')
  for (const version of versions) select.append(new Option('v' + version.number, version.snapshot))
  select.value = (versions.find((x) => x.number < v.number) ?? versions[0]).snapshot
  const output = node('div', '', 'diff')
  async function update() {
    const diff = await request<VersionDiff>(
      api + '/' + p.id + '/compare?from=' + select.value + '&to=' + v.snapshot,
    )
    output.replaceChildren(
      node(
        'h3',
        'v' +
          diff.from +
          ' → v' +
          diff.to +
          ' · ' +
          (diff.byteDelta >= 0 ? '+' : '−') +
          bytes(Math.abs(diff.byteDelta)),
      ),
    )
    for (const [key, list] of [
      [msg('清单与资料'), diff.fields],
      [msg('新增文件'), diff.added],
      [msg('变更文件'), diff.changed],
      [msg('移除文件'), diff.removed],
    ] as const)
      output.append(node('b', key + ' · ' + list.length), node('p', list.join('、') || msg('无')))
  }
  await update()
  open(msg('对比版本 · v') + v.number)
  select.onchange = () => run(update)
  panel.append(field(msg('基准版本'), select), output)
}
function render(p: CreatorProject) {
  const { community, pending, blocked } = p.channels
  const first = p.versions[0]
  const overview = node('div', '', 'card overview')
  const summary = node('div', '', 'summary')
  const identifier = node('strong', first.manifest.genre + ' / ' + p.id)
  identifier.title = p.id
  summary.append(
    identifier,
    node('h2', first.manifest.title),
    node('p', blocked ? msg('已全站下架，请联系运营。') : first.manifest.hint),
  )
  overview.append(summary)
  if (first.snapshot === community || first.snapshot === p.live) {
    const image = node('img')
    image.alt = ''
    image.decoding = 'async'
    image.onerror = () => image.remove()
    const base = gameRoot(p.id, first.snapshot, -1)
    image.src =
      (first.snapshot === community ? base.replace('/games/', '/community/') : base) +
      first.metadata.cover
    overview.append(image)
  }
  const links = node('div', '', 'bar')
  if (community) links.append(button(msg('分享社区版'), () => share(p.id, true)))
  if (p.live) links.append(button(msg('分享推荐版'), () => share(p.id, false)))
  overview.append(links)
  if (product) {
    const box = node('div', '', 'rank-form')
    const rank = node('input')
    rank.type = 'number'
    rank.min = '0'
    rank.max = '999'
    rank.inputMode = 'numeric'
    rank.required = true
    const previous = ranks.get(p.id) ?? 0
    rank.value = String(previous)
    const label = say('主页顺序 · 0–999，大数在前', 'Profile order · 0–999, highest first')
    rank.setAttribute('aria-label', label)
    box.append(
      node('small', label),
      rank,
      button(say('保存排序', 'Save order'), () =>
        run(async () => {
          if (!rank.checkValidity()) throw Error(label)
          await request(api + '/' + p.id + '/rank', { previous, rank: rank.valueAsNumber })
          ranks.set(p.id, rank.valueAsNumber)
          await loadIndex('', p.id)
        }),
      ),
      button(say('整改记录', 'Review history'), () => feedback(p, first)),
    )
    overview.append(box)
  }
  details.replaceChildren(overview, node('h3', msg('版本记录')))
  for (const v of p.versions) {
    const row = node('article', '', 'card')
    const head = node('div', '', 'bar')
    head.append(
      node('h3', 'v' + v.number),
      node('small', new Date(v.created).toLocaleString() + ' · ' + bytes(v.bytes)),
    )
    const current = v.snapshot === community,
      live = v.snapshot === p.live,
      reviewing = v.snapshot === pending
    if (current) head.append(node('span', msg('社区版'), 'tag'))
    if (live) head.append(node('span', msg('推荐版'), 'tag'))
    if (reviewing) head.append(node('span', msg('待审核'), 'tag pending'))
    if (!current && !live && !reviewing)
      head.append(node('span', v.published ? msg('历史版') : msg('草稿'), 'tag old'))
    const controls = node('div', '', 'bar')
    const grant = () => request<Preview>(api + '/' + p.id + '/' + v.snapshot + '/preview', {})
    controls.append(
      button(msg('预览'), () => run(async () => preview(v, (await grant()).url))),
      button(v.published ? msg('查看资料') : msg('编辑资料'), () =>
        run(async () => edit(p, v, await grant())),
      ),
    )
    if (import.meta.env.VITE_NEXT === '1')
      controls.append(
        button(say('接入报告', 'Report'), () => checks(p, v)),
        button(say('数据与愿望', 'Insights'), () => insights(p, v, current)),
      )
    if (import.meta.env.VITE_P50 === '1')
      controls.append(button('联测与媒体', () => run(() => labPanel(p, v)), 'lab-open'))
    if (p.versions.length > 1) controls.append(button(msg('对比'), () => run(() => compare(p, v))))
    if (!blocked) {
      const add = (action: Exclude<Action, 'metadata'>, cls = '') =>
        controls.append(button(labels[action], () => confirm(p, v, action), cls))
      add(current ? 'withdraw' : 'community', current ? '' : 'primary')
      if (reviewing) add('cancel')
      else if (!pending && current && !live) add('submit', 'primary')
    }
    row.append(head)
    if (import.meta.env.VITE_P50 === '1' && v.optimization)
      row.append(enginePanel(p, v, () => show(p.id)))
    if (v.manifest.title !== first.manifest.title) row.append(node('b', v.manifest.title))
    if (v.metadata.notes) row.append(node('p', v.metadata.notes))
    if (v.rejection) row.append(node('p', msg('审核未通过 · ') + v.rejection, 'error'))
    row.append(controls)
    details.append(row)
  }
  if (p.more) details.append(button(msg('加载更早版本'), () => run(() => show(p.id, p))))
}
