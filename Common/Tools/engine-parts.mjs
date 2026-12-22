import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFile, writeFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, brotliDecompress, constants, crc32 } from 'node:zlib'
import { zipSync } from 'fflate'
const { fromBufferPromise } = createRequire(new URL('../../Server/package.json', import.meta.url))(
  'yauzl',
)
const compress = promisify(brotliCompress),
  decompress = promisify(brotliDecompress)
const MiB = 1024 ** 2,
  limit = 64 * MiB
const digest = (data) => createHash('sha256').update(data).digest('hex')
const check = (ok, msg) => {
  if (!ok) throw new Error(msg)
}
const signature = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])
const valid = (bytes) =>
  check(
    bytes.length >= 8 && bytes.subarray(0, 8).equals(signature) && WebAssembly.validate(bytes),
    'Wasm 无效、不完整或当前 Node 无法识别。请检查原文件、分片和引擎导出压缩选项。',
  )
const fmt = 'flipplay.parts.v1'
const config = {
  unity: { prefix: 'part-', name: 'star.wasm', size: 4 * MiB },
  godot: { prefix: 'runtime-', name: 'moon.wasm', size: 4930000 },
}

// Read only selected entries into bounded memory. Never write an archive pathname to disk.
async function readZip(data, accept) {
  const zip = await fromBufferPromise(data, {
    lazyEntries: true,
    strictFileNames: true,
    validateEntrySizes: true,
  })
  const files = new Map()
  let total = 0
  try {
    check(zip.entryCount <= 500, 'ZIP 条目超过 500 个')
    for await (const entry of zip.eachEntry()) {
      const key = entry.fileName
      if (!accept(key)) continue
      check(!files.has(key) && !(entry.generalPurposeBitFlag & 1), 'ZIP 中存在重复或加密的目标条目')
      check(entry.uncompressedSize <= limit - total, '所选文件展开后超过 64 MiB')
      let size = 0
      const pieces = []
      for await (const buf of await zip.openReadStreamPromise(entry)) {
        size += buf.length
        total += buf.length
        check(total <= limit && size <= entry.uncompressedSize, 'ZIP 长度异常')
        pieces.push(buf)
      }
      const content = Buffer.concat(pieces)
      check(size === entry.uncompressedSize && crc32(content) === entry.crc32, 'ZIP 校验失败')
      files.set(key, content)
    }
  } finally {
    zip.close()
  }
  return files
}
const archive = (files) =>
  Buffer.from(zipSync(files, { level: 0, mtime: new Date('2022-01-01T00:00:00Z') }))
async function joinFiles(input) {
  const files = await readZip(input, (name) =>
    /^(?:(?:runtime-|part-)\d+\.wasmbr|parts\.json|moon\.jsbr|moon\.pck|star\.framework\.jsbr|star\.databr)$/.test(
      name,
    ),
  )
  const manifest = files.has('parts.json') ? JSON.parse(files.get('parts.json').toString('utf8')) : null
  const parts = [...files.keys()].filter((key) => key.endsWith('.wasmbr'))
  check(
    parts.length > 0 && parts.length <= 128,
    '未找到支持的分片，需在 ZIP 根目录提供 part- 或 runtime- 序列',
  )
  const engine = parts[0].startsWith('runtime-') ? 'godot' : 'unity'
  const { prefix, name } = config[engine]
  if (files.has('parts.json'))
    check(
      manifest?.format === fmt &&
        manifest.engine === engine &&
        Array.isArray(manifest.parts) &&
        manifest.parts.length === parts.length,
      '分片清单不匹配',
    )
  const chunks = []
  let used = 0
  async function unpack(bytes) {
    const buf = await decompress(bytes, { maxOutputLength: 8 * MiB })
    used += buf.length
    check(buf.length > 0 && used <= limit, '还原文件超出大小限制')
    return buf
  }
  for (let i = 0; i < parts.length; i++) {
    const key = prefix + i + '.wasmbr'
    check(files.has(key), '缺少分片 ' + key)
    const buf = await unpack(files.get(key))
    if (manifest)
      check(
        manifest.parts[i]?.file === key &&
          manifest.parts[i].size === buf.length &&
          manifest.parts[i].bytes === files.get(key).length &&
          manifest.parts[i].sha256 === digest(buf),
        '分片内容与清单不符',
      )
    chunks.push(buf)
  }
  const wasm = Buffer.concat(chunks)
  valid(wasm)
  const sha256 = digest(wasm)
  if (manifest) check(manifest.sha256 === sha256 && manifest.size === wasm.length, '完整文件校验失败')
  const out = { [name]: wasm }
  const side = engine === 'unity' ? ['star.framework.jsbr', 'star.databr'] : ['moon.jsbr', 'moon.pck']
  for (const key of side)
    if (files.has(key)) {
      if (key.endsWith('br')) out[key.slice(0, -2)] = await unpack(files.get(key))
      else {
        used += files.get(key).length
        check(used <= limit, '还原文件超出大小限制')
        out[key] = files.get(key)
      }
    }
  return {
    buffer: archive(out),
    engine,
    parts: chunks.length,
    bytes: wasm.length,
    sha256,
    verified: !!manifest,
  }
}
export async function convert(input, mode) {
  check(input.length > 0 && input.length <= limit, '输入文件需在 64 MiB 以内')
  if (mode === 'restore') return joinFiles(input)
  check(['unity', 'godot'].includes(mode), '请选择 unity、godot 或 restore')
  let source = input
  if (input.subarray(0, 2).toString() === 'PK') {
    const files = await readZip(input, (name) => /\.wasm$/i.test(name))
    check(files.size === 1, 'ZIP 内必须有且只有一个未压缩的 .wasm，或直接选择单个文件')
    source = files.values().next().value
  }
  valid(source)
  const { prefix, size } = config[mode],
    out = {},
    parts = []
  async function add(chunk) {
    const packed = await compress(chunk, {
      params: { [constants.BROTLI_PARAM_QUALITY]: mode === 'godot' ? 11 : 10 },
    })
    if (packed.length > MiB) {
      const at = Math.floor(chunk.length / 2)
      await add(chunk.subarray(0, at))
      await add(chunk.subarray(at))
      return
    }
    check((await decompress(packed, { maxOutputLength: size })).equals(chunk), '回读校验失败')
    const file = prefix + parts.length + '.wasmbr'
    out[file] = packed
    parts.push({ file, bytes: packed.length, size: chunk.length, sha256: digest(chunk) })
  }
  for (let i = 0; i < source.length; i += size) await add(source.subarray(i, i + size))
  const sha256 = digest(source)
  out['parts.json'] = Buffer.from(
    JSON.stringify({ format: fmt, engine: mode, size: source.length, sha256, parts }, null, 2),
  )
  return {
    buffer: archive(out),
    parts: parts.length,
    engine: mode,
    bytes: source.length,
    sha256,
    verified: true,
  }
}
export function listen(port = 6508) {
  const origin = 'http://127.0.0.1:' + port
  let busy = false
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    )
    if (req.headers.host !== origin.slice(7)) {
      res.writeHead(403).end()
      return
    }
    if (req.method === 'GET' && (req.url === '/' || req.url === '/app.js')) {
      const html = req.url === '/'
      res.setHeader('Content-Type', html ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8')
      try {
        res.end(
          await readFile(
            new URL(html ? './engine-parts/index.html' : './engine-parts/app.js', import.meta.url),
          ),
        )
      } catch {
        res.writeHead(500).end()
      }
      return
    }
    if (
      req.method !== 'POST' ||
      req.headers.origin !== origin ||
      !/^\/(unity|godot|restore)$/.test(req.url)
    ) {
      res.writeHead(403).end()
      return
    }
    if (busy) {
      res.writeHead(429).end('本机正在处理另一份文件，请稍后重试')
      return
    }
    const size = Number(req.headers['content-length'])
    if (!Number.isSafeInteger(size) || size < 1 || size > limit) {
      res.writeHead(413).end('请选择 64 MiB 以内的文件')
      return
    }
    busy = true
    try {
      const pieces = []
      let length = 0
      for await (const buf of req) {
        length += buf.length
        check(length <= size, '长度异常')
        pieces.push(buf)
      }
      const { buffer, ...summary } = await convert(Buffer.concat(pieces), req.url.slice(1))
      res
        .writeHead(200, { 'Content-Type': 'application/zip', 'X-Parts': JSON.stringify(summary) })
        .end(buffer)
    } catch (error) {
      res.writeHead(422, { 'Content-Type': 'text/plain; charset=utf-8' }).end(error.message)
    } finally {
      busy = false
    }
  })
  server.requestTimeout = 60000
  server.listen(port, '127.0.0.1', () => console.log('本机引擎拆包工具 ' + origin + '/'))
  return server
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, path, target] = process.argv.slice(2)
  if (!mode || mode === '--serve') listen()
  else {
    check(
      path && target && target.toLowerCase().endsWith('.zip'),
      'node Common/Tools/engine-parts.mjs <unity|godot|restore> <输入文件> <输出.zip>',
    )
    check((await stat(path)).size <= limit, '文件超过 64 MiB')
    const { buffer, ...summary } = await convert(await readFile(path), mode)
    await writeFile(target, buffer, { flag: 'wx' })
    console.log(target, buffer.length, summary)
  }
}
