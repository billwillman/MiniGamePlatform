import { requestId as newRequestId } from '../runtime/request-id'
import {
  readGameEvent,
  type Envelope,
  type GameEvent,
  type Hello,
  type HostCommand,
} from '@mini/contracts'

// An opaque-origin sandbox needs '*' for the initial port transfer.
// Both preview and player transfer a fresh port with no user data.
export function connect(frame: HTMLIFrameElement, receive: (event: GameEvent) => void) {
  const session = newRequestId()
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = ({ data }) => {
    const event = readGameEvent(data, session)
    if (event) receive(event)
  }
  frame.contentWindow!.postMessage({ version: 1, session, type: 'connect' } satisfies Hello, '*', [
    port2,
  ])
  function send(body: HostCommand) {
    port1.postMessage({ version: 1, session, body } satisfies Envelope<HostCommand>)
  }
  return {
    send,
    close() {
      port1.onmessage = null
      send({ type: 'dispose' })
      port1.close()
    },
  }
}
