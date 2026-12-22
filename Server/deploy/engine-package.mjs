import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { brotliCompress, brotliDecompress, constants } from 'node:zlib'
import { unzipSync } from 'fflate'
import { convert } from '../../Common/Tools/engine-parts.mjs'

export const sha = (b) => createHash('sha256').update(b).digest('hex')
const encode = promisify(brotliCompress),
  decode = promisify(brotliDecompress)
export class Unsupported extends Error {}

// Serialized into its own local script. Only intercept the exact WASM URL.
// Keep back pressure on the browser reader rather than reconstructing a second full WASM buffer.
function install(path, parts, length) {
  const fetchFile = window.fetch.bind(window),
    target = new URL(path, location.href)
  window.fetch = async (input, init) => {
    const url = new URL(input.url || input, document.baseURI)
    if (
      url.origin !== target.origin ||
      url.pathname !== target.pathname ||
      (init?.method || input.method || 'GET') !== 'GET'
    )
      return fetchFile(input, init)
    const abort = new AbortController(),
      signal = init?.signal || input.signal
    const cancel = () => abort.abort()
    if (signal?.aborted) cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    let index = 0
    const clear = () => signal?.removeEventListener('abort', cancel)
    const stream = new ReadableStream({
      async pull(ctrl) {
        try {
          // Finish a single bounded part before exposing it to the loader. Some loaders
          // stop reading at Content-Length, before Chromium has accounted for the last read.
          const [file, expected] = parts[index]
          const r = await fetchFile(new URL(file, location.href), {
            credentials: 'omit',
            signal: abort.signal,
          })
          if (!r.ok) throw Error('Engine fragment not available')
          const chunk = new Uint8Array(await r.arrayBuffer())
          if (chunk.byteLength !== expected) throw Error('Invalid engine fragment')
          index++
          ctrl.enqueue(chunk)
          if (index === parts.length) {
            clear()
            ctrl.close()
          }
        } catch (e) {
          clear()
          cancel()
          ctrl.error(e)
        }
      },
      cancel() {
        clear()
        cancel()
      },
    })
    return new Response(stream, {
      headers: { 'Content-Type': 'application/wasm', 'Content-Length': String(length) },
    })
  }
}
export async function optimizePackage(pool, store, job) {
  const files = { ...job.files },
    names = Object.keys(files)
  async function read(entry) {
    const b = await store.read(entry.hash, false)
    if (b.length !== entry.size || sha(b) !== entry.hash) throw Error('Draft integrity')
    return b
  }
  async function put(b, br = false) {
    const hash = sha(b)
    await store.putDraft(hash, b)
    return { hash, size: b.length, ...(br ? { br: true } : {}) }
  }
  const wasm = names.find((k) => k.endsWith('.wasm'))
  let paths = [],
    reused = false
  if (wasm) {
    if (names.some((k) => /^fp-(parts\/|loader\.js$)/i.test(k)))
      throw new Unsupported('启动脚本文件名冲突')
    const entry = files[wasm],
      key = 'v1/' + job.engine + '/' + entry.hash
    let list = (await pool.query('SELECT parts FROM engine_parts_cache WHERE key=$1', [key])).rows[0]
      ?.parts
    if (list) {
      try {
        for (const part of list) await read(part.entry)
        reused = true
      } catch {
        list = null
      }
    }
    if (!list) {
      const b = await read(entry)
      if (b.subarray(0, 8).toString('hex') !== '0061736d01000000')
        throw new Unsupported('不支持该 Wasm 格式')
      const packed = unzipSync((await convert(b, job.engine)).buffer)
      const metadata = JSON.parse(Buffer.from(packed['parts.json']).toString())
      if (metadata.sha256 !== entry.hash) throw Error('Reassembly mismatch')
      list = []
      for (const { file, size } of metadata.parts)
        list.push({
          file: 'fp-parts/' + file,
          length: size,
          entry: await put(Buffer.from(packed[file])),
        })
      await pool.query(
        'INSERT INTO engine_parts_cache(key,parts) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET parts=EXCLUDED.parts',
        [key, JSON.stringify(list)],
      )
    }
    delete files[wasm]
    for (const p of list) files[p.file] = p.entry
    paths = list.map((p) => p.file)
    const params = [wasm, list.map((p) => [p.file, p.length]), entry.size]
    const js = '(' + install.toString() + ')(...' + JSON.stringify(params) + ')'
    files['fp-loader.js'] = await put(Buffer.from(js))
    const html = (await read(files['index.html'])).toString()
    files['index.html'] = await put(
      Buffer.from(html.replace(/<script\b/i, '<script src="fp-loader.js"></script><script')),
    )
  } else {
    paths = names.filter((k) => /^part-\d+\.bin$/.test(k))
    if (job.engine !== 'unity' || !paths.length) throw new Unsupported('缺少可拆分的 Wasm')
  }
  // Keep the public paths, MIME and decoded bytes of opaque engine resources unchanged.
  for (const name of names) {
    if (!(/\.(?:js|pck|data)$/.test(name) || paths.includes(name)) || files[name].size < 1024) continue
    const raw = await read(files[name])
    const compressed = await encode(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
    if (compressed.length >= raw.length) continue
    if (!(await decode(compressed, { maxOutputLength: raw.length })).equals(raw))
      throw Error('Brotli verification')
    files[name] = await put(compressed, true)
  }
  const bytes = Object.values(files).reduce((s, f) => s + f.size, 0)
  if (bytes >= job.bytes || Object.keys(files).length > 500) throw new Unsupported('未获得更小的兼容包')
  const snapshot = sha(
    JSON.stringify(
      Object.keys(files)
        .sort()
        .map((k) => [k, files[k].hash, !!files[k].br]),
    ),
  )
  return { files, snapshot, bytes, paths, reused }
}
