import { validLane, type RealtimeStatus, type RealtimeFrame, type RealtimeOpen } from '@mini/contracts'

export function connectRealtime(options: {
  onFrame: (frame: RealtimeFrame) => void
  onStatus?: (status: RealtimeStatus) => void
}) {
  let port: MessagePort | undefined,
    current: RealtimeFrame | undefined,
    timer = 0
  function close() {
    clearTimeout(timer)
    port?.postMessage({ action: 'close' })
    port?.close()
    port = undefined
    current = undefined
  }
  return {
    open(input: RealtimeOpen = { action: 'resume' }) {
      close()
      if (parent === window) return options.onStatus?.('unavailable')
      const { port1, port2 } = new MessageChannel()
      port = port1
      port1.onmessage = ({ data }) => {
        if (port !== port1) return
        clearTimeout(timer)
        if (data.frame) current = data.frame
        options.onStatus?.(data.status)
        if (data.frame) options.onFrame(data.frame)
      }
      timer = window.setTimeout(() => {
        close()
        options.onStatus?.('unavailable')
      }, 8500)
      parent.postMessage({ type: 'flipplay.realtime', version: 1 }, '*', [port2])
      port.postMessage(input)
    },
    move(lane: number) {
      if (!current?.you || current.phase !== 'playing' || !validLane(lane)) return false
      port?.postMessage({ action: 'move', lane })
      return true
    },
    start() {
      if (current?.you === 1 && current.phase === 'waiting') port?.postMessage({ action: 'start' })
    },
    invite(watch = false) {
      if (current && current.phase !== 'ended') port?.postMessage({ action: 'invite', watch })
    },
    leave() {
      if (current?.you) port?.postMessage({ action: 'leave' })
    },
    close,
  }
}
