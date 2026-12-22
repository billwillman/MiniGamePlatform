import { installMultiplayer } from './multiplayer'
import { measure } from './work-actions'
import { workSocial } from './work-social'
import { localizeGame } from '@mini/contracts'
import { locale, say, contentSummary } from '@mini/web-shared'
import { authorizedList, loadAuthorized, clearAuthorized } from '../cache/authorized'
import { initLanguage } from '@mini/web-shared'
import { msg } from '@mini/web-shared'
import { GameSession, Sound, gameRoot } from '@mini/web-shared'
import { isManifest, isId, type GameManifest, type ChannelRelease } from '@mini/contracts'
import { attachGesture } from '../feed/gesture'
import { remembered, keepBest, bests } from '../bridge/deferred'
import './playback.css'
const next = import.meta.env.VITE_NEXT === '1'
if (next) installMultiplayer()
let opened: (() => void) | undefined
let measured: ReturnType<typeof measure> | undefined
type Package = { id: string; title: string; url: string; hash: string; bytes: number }
initLanguage('header a:last-child')
const intro = document.querySelector('#intro')!,
  title = document.querySelector('h1')!,
  channel = document.querySelector('small')!,
  area = document.querySelector('section')!
const games = 'flipplay-samples-v1'
const size = (n: number) => Math.ceil(n / 1024) + ' KB'
function action(label: string, run: () => unknown, primary = false) {
  const button = document.createElement('button')
  button.textContent = label
  button.classList.toggle('primary', primary)
  button.onclick = async () => {
    button.disabled = true
    try {
      await run()
    } catch (e) {
      intro.textContent = e instanceof Error ? e.message : msg('操作失败，请重试')
    } finally {
      button.disabled = false
    }
  }
  return button
}
async function check(entry: Package, response: Response) {
  const bytes = await response.arrayBuffer()
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
  if (hash !== entry.hash || bytes.byteLength !== entry.bytes)
    throw Error(msg('离线包不完整，移除后重新保存'))
  const data = JSON.parse(new TextDecoder().decode(bytes))
  if (!isManifest(data.manifest) || data.manifest.id !== entry.id || typeof data.html !== 'string')
    throw Error(msg('游戏版本无效'))
  return data
}
async function offline() {
  title.textContent = msg('离线游戏')
  channel.textContent = msg('ON DEVICE  /  本机保存')
  if (!('serviceWorker' in navigator) || !window.caches)
    throw Error(msg('当前浏览器无法保存离线游戏，可返回首页联网游玩。'))
  await navigator.serviceWorker.register('/sw.js').catch(async () => {
    if (!(await navigator.serviceWorker.getRegistration('/')))
      throw Error(msg('离线组件未准备好，请联网重试'))
  })
  await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) =>
      setTimeout(() => reject(Error(msg('离线组件准备超时，请检查网络后刷新'))), 10000),
    ),
  ])
  const index: Package[] = await (await fetch('/local-games.json')).json()
  const cache = await caches.open(games)
  const files = new Set<string>()
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname
    if (index.some((item) => item.url === path)) files.add(path)
    else await cache.delete(request)
  }
  const total = index.reduce((sum, g) => sum + (files.has(g.url) ? g.bytes : 0), 0)
  intro.textContent =
    msg('已保存 ') +
    files.size +
    msg(' 款 · ') +
    size(total) +
    msg(' / 16 MB。仅内置版可离线游玩，单局成绩不上传。')
  area.replaceChildren()
  let totalExtra = 0
  if (next) {
    totalExtra = await authorizedList(
      area,
      async (key) => {
        const data = await loadAuthorized(key)
        run(data.manifest, 'about:blank', data.html, '', data.channel + '.' + data.snapshot)
      },
      offline,
    )
    intro.textContent =
      say('本机 · 内置版 ', 'On device · Samples ') +
      size(total) +
      ' / 16 MB · ' +
      say('授权版 ', 'Licensed ') +
      size(totalExtra) +
      ' / 16 MB'
  }
  for (const entry of index) {
    const row = document.createElement('article'),
      name = document.createElement('div'),
      detail = document.createElement('span')
    const saved = files.has(entry.url)
    detail.textContent = (saved ? msg('已就绪') : msg('未保存')) + ' · ' + size(entry.bytes)
    name.append(entry.title, detail)
    row.append(name)
    if (saved)
      row.append(
        action(msg('移除'), async () => {
          await cache.delete(entry.url)
          await offline()
        }),
      )
    row.append(
      action(
        saved ? msg('开玩') : msg('保存离线'),
        async () => {
          if (saved) {
            const r = await cache.match(entry.url)
            if (!r) throw Error(msg('缓存已由系统清理，请刷新'))
            const { manifest, html } = await check(entry, r)
            run(manifest, 'about:blank', html, '', 'sample.' + entry.hash)
          } else {
            if (total + entry.bytes > 16 * 1024 * 1024)
              throw Error(msg('超出 16 MB 预算，请移除其他离线游戏'))
            const res = await fetch(entry.url, {
              credentials: 'omit',
              signal: AbortSignal.timeout(12000),
            })
            if (!res.ok) throw Error(msg('下载失败，请联网重试'))
            await check(entry, res.clone())
            await cache.put(entry.url, res)
            await offline()
          }
        },
        true,
      ),
    )
    area.append(row)
  }
  if (files.size || totalExtra)
    area.append(
      action(msg('清空离线游戏'), async () => {
        if (next) await clearAuthorized()
        await caches.delete(games)
        await offline()
      }),
    )
}
function run(manifest: GameManifest, url: string, html?: string, description = '', version = '') {
  const localOwner = import.meta.env.VITE_P50 === '1' && html ? remembered() : ''
  const slot = manifest.id + '.' + version
  let best = localOwner ? (bests(localOwner).find((item) => item.game === slot)?.score ?? -1) : -1
  title.textContent = manifest.title
  document.body.classList.add('running')
  intro.textContent = manifest.hint + (description ? ' · ' + description : '')
  const pane = document.createElement('div'),
    score = document.createElement('b'),
    bar = document.createElement('nav')
  pane.id = 'pane'
  area.replaceChildren(pane, bar)
  if (html) channel.textContent = msg('离线版 · 仅本机')
  const sound = new Sound()
  const start = action(
    msg('准备中'),
    () => (session.state === 'play' ? session.demo() : session.play()),
    true,
  )
  start.disabled = true
  const volume = action(msg('开启声音'), () => {
    sound.toggle()
    volume.textContent = sound.muted ? msg('开启声音') : msg('静音')
  })
  bar.append(score, volume, start)
  if (html) bar.append(action(msg('返回列表'), () => location.assign('/playback.html')))
  else if (next) {
    const home = action(say('回首页', 'Home'), () => location.assign('/'))
    home.className = 'compact-home'
    bar.append(home)
  }
  const session = new GameSession(
    pane,
    { ...manifest, url },
    sound,
    {
      change: (state, err) => {
        if (state === 'play' && pane.dataset.state !== 'play') opened?.()
        measured?.(state)
        pane.dataset.state = state
        if (next && state === 'error' && !bar.querySelector('.retry')) {
          const retry = action(say('重新加载', 'Retry'), () => location.reload())
          retry.className = 'retry'
          bar.append(retry)
        }
        start.disabled = state === 'loading' || state === 'error'
        start.textContent =
          state === 'play' ? msg('退出本局') : state === 'error' ? msg('加载失败') : msg('开始游戏')
        if (err) intro.textContent = err
      },
      score: (n) => {
        score.textContent = n + msg(' 分')
        if (localOwner && pane.dataset.state === 'play' && n > best && Number.isSafeInteger(n)) {
          best = n
          keepBest(localOwner, slot, n)
        }
        if (localOwner && best >= 0)
          channel.textContent = say('离线版 · 本机最佳 ', 'Offline · Local best ') + best
      },
    },
    false,
    html,
  )
  attachGesture(pane, {
    isPlaying: () => session.state === 'play',
    play: (p) => session.play(p),
    input: (phase, p) => session.input(phase, p),
    switchBy: () => {},
  })
  document.addEventListener('visibilitychange', () => session.sync(document.hidden))
  addEventListener('pagehide', (e) => {
    if (!e.persisted) session.dispose()
  })
}
async function boot() {
  const [, kind, id] = location.pathname.split('/')
  if (kind !== 'p' && kind !== 'g') return offline()
  const community = kind === 'p'
  if (next && community) measured = measure('community')
  channel.textContent = community ? msg('社区版 · 独立试玩') : msg('推荐版')
  if (!isId(id)) throw Error(msg('无效的作品地址'))
  if (next) area.replaceChildren(action(say('返回首页', 'Back home'), () => location.assign('/')))
  const r = await fetch('/api/v1/channels/' + (community ? 'community' : 'recommended') + '/' + id, {
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
  })
  if (!r.ok) throw Error(msg('作品未发布或已下架'))
  const { manifest, snapshot, metadata }: ChannelRelease = await r.json()
  if (!isManifest(manifest) || manifest.id !== id || !/^[a-f0-9]{64}$/.test(snapshot))
    throw Error(msg('无效的作品版本'))
  if (!community) {
    const params = new URLSearchParams({ game: id })
    const query = new URLSearchParams(location.search)
    if (next && query.has('room')) {
      params.set('room', query.get('room')!)
      if (query.get('watch') === '1') params.set('watch', '1')
    }
    return location.replace('/?' + params)
  }
  const copy = next ? localizeGame(manifest, locale) : manifest
  if (next)
    opened = workSocial(
      { ...copy, snapshot },
      gameRoot(id, snapshot, 2).replace('/games/', '/community/'),
    )
  const t = metadata.translations
  const description =
    locale === 'zh-CN'
      ? metadata.description
      : t?.[locale]?.description || t?.en?.description || metadata.description
  if (import.meta.env.VITE_P39 === '1') channel.textContent += ' · ' + contentSummary(metadata)
  if (import.meta.env.VITE_P50 === '1')
    void fetch('/api/v1/channels/video/list/' + id, { signal: AbortSignal.timeout(4000) })
      .then(async (r) => {
        if (!r.ok) return
        const clips: { clip: string; slot: string }[] = await r.json()
        if (!clips.length) return
        const link = action(say('游戏预告片', 'Watch trailer'), () => {
          const slot = innerHeight > innerWidth ? 'tall' : 'wide'
          const clip = clips.find((x) => x.slot === slot) ?? clips[0]
          const dialog = document.createElement('dialog')
          dialog.className = 'trailer-preview'
          dialog.setAttribute('aria-label', link.textContent || '')
          const video = document.createElement('video')
          video.controls = video.playsInline = true
          video.src = '/api/v1/channels/video/file/' + clip.clip
          video.onerror = () => {
            const error = document.createElement('p')
            error.textContent = say(
              '当前预告片无法播放，请刷新重试',
              'Could not play this trailer. Please refresh.',
            )
            video.replaceWith(error)
          }
          dialog.append(
            video,
            action(say('关闭', 'Close'), () => dialog.close()),
          )
          dialog.onclose = () => {
            video.pause()
            dialog.remove()
          }
          document.body.append(dialog)
          dialog.showModal()
          void video.play().catch(() => {})
        })
        intro.after(link)
      })
      .catch(() => {})
  run(copy, gameRoot(id, snapshot, 2).replace('/games/', '/community/'), undefined, description)
}
void boot().catch((e) => {
  measured?.('error')
  intro.textContent =
    next && (e.name === 'TimeoutError' || e.name === 'TypeError')
      ? say('网络暂不可用，请重试或返回首页', 'Network unavailable. Retry or go back.')
      : e.message
  if (location.pathname.startsWith('/p/') || location.pathname.startsWith('/g/'))
    title.textContent = msg('暂时无法打开')
  area.append(action(msg('重新加载'), () => location.reload()))
})
