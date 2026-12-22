import type { ActionSource } from '@mini/contracts'
import { locale } from '@mini/web-shared'
import './actions.css'

export function installActions() {
  let active = false,
    last = 0
  window.addEventListener('message', (event) => {
    if (event.data?.type !== 'flipplay.actions' || event.data.version !== 1 || event.ports.length !== 1)
      return
    const extended = import.meta.env.VITE_P50 === '1' && event.data.features === true
    const port = event.ports[0]
    const source: ActionSource = event.data.source
    const frame = [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-actions]')].find(
      (f) => f.contentWindow === event.source,
    )
    const valid = () =>
      frame?.isConnected &&
      frame.dataset.actions?.split(' ').includes(source) &&
      !frame.hasAttribute('srcdoc') &&
      !document.hidden
    if (
      !frame ||
      !valid() ||
      (source !== 'microphone' && source !== 'camera') ||
      !isSecureContext ||
      !navigator.mediaDevices?.getUserMedia ||
      active ||
      Date.now() - last < 1000 ||
      document.querySelector('dialog[open]')
    ) {
      port.postMessage('stop')
      port.close()
      return
    }
    active = true
    last = Date.now()
    const title = frame.title
    const mic = source === 'microphone'
    const dialog = document.createElement('dialog'),
      message = document.createElement('p')
    const allow = document.createElement('button'),
      cancel = document.createElement('button'),
      end = document.createElement('button')
    const abort = new AbortController(),
      { signal } = abort
    dialog.className = 'rally-share'
    const label = mic ? '麦克风' : '摄像头'
    const device = mic ? 'microphone' : 'camera'
    const sensor = mic ? 'マイク' : 'カメラ'
    message.textContent =
      locale === 'ja'
        ? '「' +
          title +
          '」が' +
          sensor +
          'で' +
          (mic ? '拍手' : '手の動き') +
          'を検出します。音声と映像は端末内で処理され、ゲームには強さとおおよその位置が届きます。いつでも停止できます。'
        : locale === 'en'
          ? title +
            ' wants to use your ' +
            device +
            ' to detect ' +
            (mic ? 'claps' : 'waves') +
            '. Audio and video stay on this device. The game only receives action strength and coarse position. You can stop at any time.'
          : '《' +
            title +
            '》请求使用' +
            label +
            '检测' +
            (mic ? '拍手' : '挥手') +
            '。音视频仅在本机处理，游戏收到动作强度与粗略位置。可随时关闭，或继续触控。'
    allow.textContent = locale === 'ja' ? '今回のみ許可' : locale === 'en' ? 'Allow once' : '本次允许'
    cancel.textContent = locale === 'ja' ? 'タッチ操作' : locale === 'en' ? 'Use touch' : '继续触控'
    end.className = 'action-stop'
    end.textContent =
      locale === 'ja' ? sensor + 'を停止' : locale === 'en' ? 'Stop ' + device : '关闭' + label
    dialog.append(message, allow, cancel)
    const observer = new MutationObserver(() => {
      if (!valid()) stop()
    })
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-actions', 'src', 'srcdoc'],
    })
    let stream: MediaStream | undefined,
      audio: AudioContext | undefined,
      video: HTMLVideoElement | undefined
    let sampling = 0
    const timeout = window.setTimeout(stop, 19500)
    function stop() {
      if (signal.aborted) return
      active = false
      abort.abort()
      observer.disconnect()
      clearTimeout(timeout)
      clearInterval(sampling)
      stream?.getTracks().forEach((track) => track.stop())
      if (video) video.srcObject = null
      void audio?.close().catch(() => {})
      dialog.remove()
      end.remove()
      port.postMessage('stop')
      port.close()
    }
    cancel.onclick = end.onclick = dialog.oncancel = stop
    port.onmessage = stop
    document.addEventListener('visibilitychange', stop, { signal })
    window.addEventListener('pagehide', stop, { signal })
    allow.onclick = async (event) => {
      if (!event.isTrusted || !valid() || signal.aborted) return stop()
      allow.disabled = true
      try {
        if (mic) {
          audio = new AudioContext()
          void audio.resume().catch(stop)
        }
        const opened = await navigator.mediaDevices.getUserMedia({
          audio: mic,
          video: mic ? false : { width: 160, height: 120, frameRate: 10 },
        })
        if (signal.aborted || !valid()) {
          opened.getTracks().forEach((t) => t.stop())
          return stop()
        }
        stream = opened
        for (const track of stream.getTracks()) track.addEventListener('ended', stop, { signal })
        const detect = audio
          ? microphone(audio, stream)
          : await camera((video = document.createElement('video')), stream)
        if (signal.aborted || !valid()) return stop()
        clearTimeout(timeout)
        dialog.remove()
        document.body.append(end)
        port.postMessage('ready')
        let triggered = false,
          lastEvent = 0
        sampling = window.setInterval(
          () => {
            try {
              const reading = detect()
              const high = reading !== undefined
              if (high && !triggered && Date.now() - lastEvent >= 450) {
                lastEvent = Date.now()
                port.postMessage(extended ? { type: 'action', ...reading } : 'action')
              }
              triggered = high
            } catch {
              stop()
            }
          },
          mic ? 50 : 100,
        )
      } catch {
        stop()
      }
    }
    document.body.append(dialog)
    dialog.showModal()
    cancel.focus()
  })
}
function microphone(context: AudioContext, stream: MediaStream) {
  const meter = context.createAnalyser()
  meter.fftSize = 2048
  context.createMediaStreamSource(stream).connect(meter)
  const samples = new Uint8Array(meter.fftSize)
  return () => {
    meter.getByteTimeDomainData(samples)
    let peak = 0
    for (const v of samples) peak = Math.max(peak, Math.abs(v - 128))
    return peak > 55 ? { strength: Math.round(peak / 16) / 8 } : undefined
  }
}
async function camera(video: HTMLVideoElement, stream: MediaStream) {
  video.playsInline = true
  video.muted = true
  video.srcObject = stream
  await video.play()
  const tile = document.createElement('canvas')
  tile.width = 16
  tile.height = 12
  const ctx = tile.getContext('2d', { willReadFrequently: true })!
  let last: Uint8ClampedArray | undefined
  return () => {
    ctx.drawImage(video, 0, 0, 16, 12)
    const pixels = ctx.getImageData(0, 0, 16, 12).data
    let changed = 0,
      x = 0
    if (last)
      for (let i = 1; i < pixels.length; i += 4)
        if (Math.abs(last[i] - pixels[i]) > 36) {
          changed++
          x += ((i - 1) / 4) % 16
        }
    last = pixels
    return changed > 30
      ? { strength: Math.round(changed / 24) / 8, column: Math.floor(((x / changed) * 5) / 16) }
      : undefined
  }
}
