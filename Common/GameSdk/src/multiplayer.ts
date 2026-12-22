import type {
  RallyOpen,
  RallyFrame,
  RallyStatus,
  RallyClientAction,
  RallyClientEvent,
} from '@mini/contracts'

/** Call only after the game is running in play mode. The host resolves the release from its own iframe. */
export function connectMultiplayer(options: {
  onFrame: (frame: RallyFrame) => void
  onStatus?: (status: RallyStatus) => void
  onInvite?: (url: string) => void
}) {
  let port: MessagePort | undefined,
    frame: RallyFrame | undefined,
    timer = 0
  function close() {
    window.clearTimeout(timer)
    port?.postMessage({ action: 'close' })
    port?.close()
    port = undefined
    frame = undefined
  }
  function issue(action: RallyClientAction) {
    if (!port) return false
    port.postMessage(action)
    return true
  }
  return {
    open(input: RallyOpen = { action: 'resume' }) {
      close()
      if (parent === window) {
        options.onStatus?.('unavailable')
        return
      }
      const { port1, port2 } = new MessageChannel()
      port = port1
      port1.onmessage = ({ data }: { data: RallyClientEvent }) => {
        if (port !== port1) return
        clearTimeout(timer)
        if (data.frame) frame = data.frame
        options.onStatus?.(data.status)
        if (data.frame) options.onFrame(data.frame)
        if (data.invite) options.onInvite?.(data.invite)
        if (data.status === 'closed') close()
      }
      timer = window.setTimeout(() => {
        close()
        options.onStatus?.('unavailable')
      }, 8500)
      parent.postMessage({ type: 'flipplay.multiplayer', version: 1 }, '*', [port2])
      issue(input)
    },
    send(amount: number) {
      if (
        !frame ||
        frame.phase !== 'playing' ||
        !frame.you ||
        !Number.isInteger(amount) ||
        amount < 1 ||
        amount > 5
      )
        return false
      const me = frame.players[frame.you - 1]
      if (me.submitted || me.left || amount > me.energy - (3 - frame.round)) return false
      return issue({ action: 'bid', round: frame.round, amount })
    },
    leave() {
      return (
        !!frame?.you && frame.phase !== 'ended' && issue({ action: 'leave', revision: frame.revision })
      )
    },
    invite(watch = false) {
      return !!frame && frame.phase !== 'ended' && issue({ action: 'invite', watch })
    },
    close,
  }
}
