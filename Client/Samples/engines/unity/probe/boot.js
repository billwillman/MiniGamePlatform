import { installEngine } from '../../../../../Common/GameSdk/src/engine'

window.FlipGame = installEngine()
// Unity's loader asks for one module. Feed the browser's compiler a sequential
// stream of validated package fragments without staging a second full copy.
const nativeFetch = window.fetch.bind(window)
window.fetch = async (url, options) => {
  const target = typeof url === 'string' ? url : url.url
  if (target?.endsWith('star.data') || target?.endsWith('star.databr')) {
    const result = await nativeFetch(url, { ...options, credentials: 'omit' })
    if (!result.ok) throw Error('Missing Unity data')
    const body = await result.arrayBuffer()
    return new Response(body, {
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.byteLength) },
    })
  }
  if (!target?.endsWith('star.wasm')) return nativeFetch(url, options)
  let index = 0
  const stop = new AbortController()
  const stream = new ReadableStream({
    async pull(controller) {
      if (index === __PARTS__) return controller.close()
      const response = await nativeFetch('part-' + index + (__BR__ ? '.wasmbr' : '.bin'), {
        signal: stop.signal,
        credentials: 'omit',
      })
      if (!response.ok) throw Error('Missing Wasm part')
      controller.enqueue(new Uint8Array(await response.arrayBuffer()))
      index++
    },
    cancel() {
      stop.abort()
    },
  })
  return new Response(stream, {
    headers: { 'Content-Type': 'application/wasm', 'Content-Length': String(__LENGTH__) },
  })
}
window
  .createUnityInstance(document.querySelector('canvas'), {
    frameworkUrl: __BR__ ? 'star.framework.jsbr' : 'star.framework.js',
    codeUrl: 'star.wasm',
    dataUrl: __BR__ ? 'star.databr' : 'star.data',
    companyName: 'FlipPlay',
    productName: 'StarProbe',
    productVersion: '1',
    devicePixelRatio: 1,
    cacheControl: () => 'no-store',
  })
  .catch((error) => {
    console.error(error)
    window.dispatchEvent(new Event('error'))
  })
