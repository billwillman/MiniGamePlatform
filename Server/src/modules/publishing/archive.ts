import { fromBufferPromise } from 'yauzl'
import { brotliDecompress, crc32 } from 'node:zlib'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { isManifest, maxArchive, type GameManifest } from '@mini/contracts'
import type { FileIndex } from '../../../db/schema/publishing'
import { engineImport } from './engine-import'
import { Problem } from './problem'

export const formats: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  pck: 'application/octet-stream',
  data: 'application/octet-stream',
  bin: 'application/octet-stream',
  wav: 'audio/wav',
  woff2: 'font/woff2',
  wasm: 'application/wasm',
  wgsl: 'text/plain; charset=utf-8',
  glsl: 'text/plain; charset=utf-8',
  vert: 'text/plain; charset=utf-8',
  frag: 'text/plain; charset=utf-8',
}
// Each .wasmbr is an independently decodable Brotli fragment. Validate it
// once on upload. Production serves them unchanged. HTTP tests may need gzip.
if (import.meta.env?.VITE_P39 === '1') formats.wasmbr = 'application/octet-stream'
if (import.meta.env?.VITE_P50 === '1') {
  formats.ico = 'image/x-icon'
  formats.jsbr = 'text/javascript'
  formats.databr = 'application/octet-stream'
}
const decodeBrotli = promisify(brotliDecompress)
export const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const partsOk = (path: string) =>
  path.length <= 180 && path.split('/').every((p) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(p))
function checkEntry(data: Map<string, Buffer>) {
  const html = data.get('index.html'),
    json = data.get('game.json'),
    cover = data.get('cover.png')
  if (!html || !json || !cover)
    throw new Problem('请将 index.html、game.json 和 cover.png 放在 ZIP 根目录')
  if (json.length > 16384 || html.length > 262144) throw new Problem('入口或清单过大')
  if (
    cover.length < 33 ||
    cover.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452' ||
    [16, 20].some((offset) => cover.readUInt32BE(offset) < 1 || cover.readUInt32BE(offset) > 4096)
  )
    throw new Problem('封面必须为有效的 PNG，边长不超过 4096')
  let raw: unknown
  try {
    raw = JSON.parse(json.toString('utf8').replace(/^\uFEFF/, ''))
  } catch {
    throw new Problem('game.json 不是有效的 JSON')
  }
  if (!isManifest(raw)) throw new Problem('game.json 与 v1 发布清单不符')
  const { version, id, title, genre, hint, accent, takeover } = raw
  const manifest: GameManifest = { version, id, title, genre, hint, accent, takeover }
  if (raw.challenge)
    manifest.challenge = { durationMs: raw.challenge.durationMs, maxScore: raw.challenge.maxScore }
  if (raw.renderers) manifest.renderers = raw.renderers
  if (raw.sdk) manifest.sdk = raw.sdk
  if (raw.platforms) manifest.platforms = raw.platforms
  if (raw.orientation) manifest.orientation = raw.orientation
  if (raw.inputs) manifest.inputs = raw.inputs
  if (raw.locales) manifest.locales = raw.locales
  if (raw.offline) manifest.offline = raw.offline
  if (raw.multiplayer) manifest.multiplayer = raw.multiplayer
  if (raw.preload === 'paused') manifest.preload = raw.preload
  const source = html.toString('utf8').replace(/<!--[\s\S]*?-->/g, '')
  let script = false
  for (const [, tag, attrs] of source.matchAll(/<(script|link|img)\b([^>]*)>/gi)) {
    const ref = attrs.match(/\s(?:src|href)\s*=\s*["']([^"']+)["']/i)?.[1]
    if (!ref) continue
    const path = ref.split(/[?#]/)[0].replace(/^\.\//, '')
    if (!partsOk(path) || !data.has(path))
      throw new Problem('入口引用了缺失或非本地文件：' + path.slice(0, 120))
    if (tag.toLowerCase() === 'script' && /\.m?js$/i.test(path)) script = true
  }
  if (!script) throw new Problem('index.html 需要引用包内 JS 入口')
  return manifest
}

export async function inspect(buffer: Buffer, maxBytes = maxArchive as number, creator?: string) {
  const importing = import.meta.env?.VITE_P50 === '1' && creator
  if (!buffer.length || buffer.length > maxBytes)
    throw new Problem('ZIP 大小需在 1 B 到 ' + maxBytes / 1048576 + ' MiB 之间', 413)
  try {
    const zip = await fromBufferPromise(buffer, {
      lazyEntries: true,
      strictFileNames: true,
      validateEntrySizes: true,
    })
    const paths = new Set<string>(),
      data = new Map<string, Buffer>()
    const files: FileIndex = {}
    let bytes = 0,
      expanded = 0
    try {
      if (zip.entryCount > 500) throw new Problem('ZIP 最多包含 500 个条目')
      for await (const entry of zip.eachEntry()) {
        const dir = entry.fileName.endsWith('/')
        const path = dir ? entry.fileName.slice(0, -1) : entry.fileName
        const mode = entry.externalFileAttributes >>> 28
        if (
          !partsOk(path) ||
          paths.has(path.toLowerCase()) ||
          entry.isEncrypted() ||
          (mode !== 0 && mode !== (dir ? 4 : 8))
        )
          throw new Problem('存在不支持的路径、重复条目或加密文件')
        paths.add(path.toLowerCase())
        if (dir) continue
        const ext = path.split('.').pop()!.toLowerCase()
        if (
          !path.includes('.') ||
          !Object.hasOwn(formats, ext) ||
          (!importing && ext === 'html' && path !== 'index.html')
        )
          throw new Problem('不支持此文件：' + path)
        bytes += entry.uncompressedSize
        if (
          entry.uncompressedSize > (importing && ext === 'wasm' ? 32 : 8) * 1024 * 1024 ||
          bytes > maxBytes
        )
          throw new Problem('单文件限制 8 MiB，解压总量限制 ' + maxBytes / 1048576 + ' MiB', 413)
        const chunks: Buffer[] = []
        let length = 0
        for await (const chunk of await zip.openReadStreamPromise(entry)) {
          length += chunk.length
          if (length > entry.uncompressedSize) throw new Problem('文件大小与 ZIP 记录不符')
          chunks.push(chunk)
        }
        const file = Buffer.concat(chunks)
        if (length !== entry.uncompressedSize || crc32(file) !== entry.crc32)
          throw new Problem('ZIP 文件校验失败，请重新打包')
        if (ext === 'wasmbr' || ext === 'jsbr' || ext === 'databr') {
          try {
            const decoded = await decodeBrotli(file, { maxOutputLength: 8 * 1024 ** 2 })
            if (!decoded.length) throw Error('Empty runtime fragment')
            expanded += Math.max(0, decoded.length - length)
          } catch {
            throw new Problem('运行库分块无效或解码后超过 8 MiB', 422)
          }
        }
        if (bytes + expanded > maxBytes)
          throw new Problem('含运行库解码内容的总量超过 ' + maxBytes / 1048576 + ' MiB', 413)
        data.set(path, file)
      }
    } finally {
      zip.close()
    }
    const engine = importing ? await engineImport(data, importing) : undefined
    bytes = 0
    const unique = new Set<string>()
    for (const [path, file] of data) {
      if ((path.endsWith('.html') && path !== 'index.html') || unique.has(path.toLowerCase()))
        throw new Problem('入口名称或文件路径冲突')
      unique.add(path.toLowerCase())
      if (file.length > (engine && path.endsWith('.wasm') ? 32 : 8) * 1048576)
        throw new Problem('单文件超过上限', 413)
      files[path] = { hash: digest(file), size: file.length }
      bytes += file.length
    }
    if (bytes + expanded > maxBytes || data.size > 500)
      throw new Problem('添加启动页后总量超过上传额度', 413)
    const manifest = checkEntry(data)
    const snapshot = digest(
      JSON.stringify(
        Object.keys(files)
          .sort()
          .map((path) => [path, files[path].hash]),
      ),
    )
    return { snapshot, bytes, files, manifest, data, engine }
  } catch (error) {
    if (error instanceof Problem) throw error
    throw new Problem('无法读取 ZIP，请检查压缩包是否完整且路径合法')
  }
}
