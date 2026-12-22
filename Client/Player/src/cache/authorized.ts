import { isManifest, type GameManifest } from '@mini/contracts'
import { say } from '@mini/web-shared'
import { api, ApiError } from '../features/player-api'
import { node, button } from '../features/community-ui'

type Channel = 'community' | 'recommended'
type Permit = {
  manifest: GameManifest
  files: Record<string, { hash: string; size: number }>
  expires: number
}
type Entry = {
  manifest: GameManifest
  snapshot: string
  channel: Channel
  html: string
  expires: number
}
const bucket = 'flipplay-licensed-v1'
const budget = 16 * 1024 * 1024
const invalid = () =>
  Error(say('离线包无效或已到期，请联网重新保存', 'Invalid or expired copy. Save again online.'))
const unsupported = () =>
  Error(say('此游戏需要联网，当前仅支持独立 JS 和样式入口', 'Requires an online connection'))
const permit = (id: string, snapshot: string, channel: Channel) =>
  api<Permit>(
    '/social/offline/' + id + '/' + snapshot + '?channel=' + channel,
    undefined,
    undefined,
    false,
    3500,
  )
const digest = async (data: ArrayBuffer) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
const exclusive = <T>(job: () => Promise<T>) =>
  navigator.locks ? navigator.locks.request(bucket, job) : job()

// Only accept self-contained entries. Never register an uploaded document as a
// same-origin page. It is decoded in memory solely for GameSession's sandbox.
async function assemble(root: string, files: Permit['files']) {
  const signal = AbortSignal.timeout(15000)
  async function file(path: string) {
    if (!Object.hasOwn(files, path)) throw unsupported()
    const response = await fetch(root + path, { signal, credentials: 'omit', cache: 'no-store' })
    if (!response.ok) throw invalid()
    const bytes = await response.arrayBuffer()
    if (bytes.byteLength !== files[path].size || (await digest(bytes)) !== files[path].hash)
      throw invalid()
    return new TextDecoder().decode(bytes)
  }
  let html = await file('index.html')
  const refs = Array.from(
    html.matchAll(
      /<(?:script|link)\b[^>]+(?:src|href)=["'](?:\.\/)?([\w./-]+)["'][^>]*>(?:<\/script>)?/gi,
    ),
  )
  if (!refs.length || refs.length > 8 || refs.some(([, path]) => !/\.(js|css)$/.test(path)))
    throw unsupported()
  const policy =
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\">"
  const content = await Promise.all(refs.map(([, path]) => file(path)))
  if (!refs.some(([, path]) => path.endsWith('.js'))) throw unsupported()
  for (const [index, [tag, path]] of refs.entries()) {
    const source = content[index]
    if (path.endsWith('.css'))
      html = html.replace(tag, () => '<style>' + source.replace(/<\/style/gi, '<\\/style') + '</style>')
    else
      html = html.replace(
        tag,
        () =>
          '<script' +
          (/type=["']module/i.test(tag) ? ' type="module"' : '') +
          '>' +
          source.replace(/<\/script/gi, '<\\/script') +
          '</script>',
      )
  }
  // Set policy before any author-controlled bytes.
  return '<!doctype html>' + policy + html.replace(/^\s*<!doctype html>/i, '')
}
export async function saveAuthorized(
  game: GameManifest & { snapshot: string },
  root: string,
  channel: Channel,
) {
  if (!window.caches || !navigator.serviceWorker || game.multiplayer || game.offline !== 'allow')
    throw unsupported()
  await navigator.serviceWorker.register('/sw.js')
  await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(invalid()), 10000)),
  ])
  const { manifest, files, expires } = await permit(game.id, game.snapshot, channel)
  const html = await assemble(root, files)
  const data = new TextEncoder().encode(
    JSON.stringify({ manifest, snapshot: game.snapshot, channel, expires, html } satisfies Entry),
  )
  const hash = await digest(data.buffer)
  const key = '/__licensed/' + channel + '/' + game.id
  await exclusive(async () => {
    const cache = await caches.open(bucket)
    let total = data.length,
      count = 0
    for (const req of await cache.keys()) {
      if (new URL(req.url).pathname === key) continue
      const entry = await cache.match(req)
      if (!entry || Number(entry.headers.get('expires-at')) <= Date.now()) {
        await cache.delete(req)
        continue
      }
      total += Number(entry.headers.get('bytes'))
      count++
    }
    if (total > budget || count >= 16)
      throw Error(say('授权版最多 16 款、16 MB，请先清理', 'Remove a saved game first'))
    await cache.put(
      key,
      new Response(data, {
        headers: { digest: hash, bytes: String(data.length), 'expires-at': String(expires) },
      }),
    )
  })
}
async function read(cache: Cache, key: string) {
  const response = await cache.match(key)
  if (!response) throw invalid()
  const bytes = await response.arrayBuffer()
  if ((await digest(bytes)) !== response.headers.get('digest')) throw invalid()
  const row: Entry = JSON.parse(new TextDecoder().decode(bytes))
  if (
    !isManifest(row.manifest) ||
    row.manifest.multiplayer ||
    row.manifest.offline !== 'allow' ||
    !Number.isFinite(row.expires) ||
    row.expires <= Date.now()
  )
    throw invalid()
  return { row, bytes: bytes.byteLength }
}
export async function loadAuthorized(key: string) {
  const cache = await caches.open(bucket)
  let item: Entry | undefined
  try {
    item = (await read(cache, key)).row
    if (navigator.onLine) await permit(item.manifest.id, item.snapshot, item.channel)
  } catch (error) {
    if (error instanceof ApiError && ![403, 404].includes(error.status)) {
      if (!navigator.onLine && item) return item
      throw error
    }
    await cache.delete(key)
    throw invalid()
  }
  return item
}
export async function authorizedList(
  area: Element,
  play: (key: string) => Promise<void>,
  refresh: () => Promise<void>,
) {
  const cache = await caches.open(bucket)
  let total = 0
  for (const request of await cache.keys()) {
    const key = request.url
    try {
      const { row, bytes } = await read(cache, key)
      const line = node('article')
      line.append(
        node(
          'div',
          '',
          row.manifest.title +
            ' · ' +
            Math.ceil(bytes / 1024) +
            ' KB · ' +
            say('有效至 ', 'Until ') +
            new Date(row.expires).toLocaleString(),
        ),
        button(say('移除', 'Remove'), async () => {
          await cache.delete(key)
          await refresh()
        }),
        button(
          say('开玩', 'Play'),
          async () => {
            try {
              await play(key)
            } catch (error) {
              if (!(await cache.match(key))) await refresh()
              throw error
            }
          },
          'primary',
        ),
      )
      area.append(line)
      total += bytes
    } catch {
      await cache.delete(key)
    }
  }
  return total
}
export async function clearAuthorized() {
  await caches.delete(bucket)
}
