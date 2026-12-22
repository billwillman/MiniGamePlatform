import { installEngine } from '../../../Common/GameSdk/src/engine'
window.FlipPlay = installEngine()
// The stock engine expects a Response for streaming compilation. Bundle only our
// local, release-specific WASM in pieces. No remote URL or inline script is needed.
const nativeFetch = window.fetch.bind(window)
window.fetch = async function (url, options) {
  if (__BROTLI__ && typeof url === 'string' && url.endsWith('moon.pck')) {
    const pack = await nativeFetch(url, { ...options, credentials: 'omit' })
    if (!pack.ok) throw Error('Missing game pack')
    return new Response(await pack.arrayBuffer(), { headers: pack.headers })
  }
  if (typeof url !== 'string' || !url.endsWith('moon.wasm')) return nativeFetch(url, options)
  // Keep one fragment ahead. Only read as fast as the WASM consumer; one
  // failed or cancelled request must also cancel the speculative download.
  const abort = new AbortController()
  const fetchPart = (i) =>
    nativeFetch('./runtime-' + i + (__BROTLI__ ? '.wasmbr' : '.bin'), {
      signal: abort.signal,
      credentials: 'omit',
    }).catch(() => null)
  let index = 0,
    pending = fetchPart(0),
    reader
  const source = new ReadableStream({
    async pull(controller) {
      try {
        while (index < __PARTS__) {
          if (!reader) {
            const part = await pending
            if (!part?.ok || !part.body) throw Error('Missing engine chunk')
            if (index + 1 < __PARTS__) pending = fetchPart(index + 1)
            if (__BROTLI__) {
              // Drain the entire HTTP response before transferring ownership
              // to the compiler. Raw fragments are bounded at 5 MiB on export.
              controller.enqueue(new Uint8Array(await part.arrayBuffer()))
              index++
              return
            }
            reader = part.body.getReader()
          }
          const chunk = await reader.read()
          if (!chunk.done) {
            controller.enqueue(chunk.value)
            return
          }
          reader.releaseLock()
          reader = undefined
          index++
        }
        controller.close()
      } catch (e) {
        abort.abort()
        controller.error(e)
      }
    },
    cancel() {
      abort.abort()
    },
  })
  return new Response(__BROTLI__ ? source : source.pipeThrough(new DecompressionStream('gzip')), {
    headers: { 'Content-Type': 'application/wasm' },
  })
}
const engine = new Engine({
  executable: 'moon',
  mainPack: 'moon.pck',
  persistentPaths: [],
  focusCanvas: false,
  canvas: document.querySelector('canvas'),
})
engine.startGame().catch((err) => {
  console.error(err)
  window.dispatchEvent(new Event('error'))
})
