import { fork } from 'node:child_process'
import { once } from 'node:events'
import { request } from 'node:http'
import { dirname, join } from 'node:path'

// A slot owns a distinct child. Retain only the latest serializable checkpoint per room.
export async function startReferee(entry, database, origin, tls = false) {
  const distributed = dirname(entry).endsWith('dist-p50')
  const slots = Array.from({ length: distributed ? 2 : 1 }, () => ({
    port: 0,
    records: new Map(),
    child: null,
    starts: 0,
  }))
  let stopping = false
  const active = new Set()
  async function spawn(i) {
    if (stopping) return
    const slot = slots[i]
    slot.starts++
    const child = fork(join(dirname(entry), 'referee.mjs'), [], {
      windowsHide: true,
      execArgv: distributed ? ['--max-old-space-size=128'] : [],
      env: {
        SystemRoot: process.env.SystemRoot,
        P9_DATABASE_URL: database,
        P9_PLAYER_ORIGIN: origin,
        ...(tls ? { P9_REFEREE_TLS: '1', NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS } : {}),
        ...(distributed ? { P50_SHARD: String(i) } : {}),
      },
    })
    slot.child = child
    const timer = setTimeout(() => child.kill(), 10000)
    child.on('error', () => {})
    child.once('exit', () => {
      if (slot.child !== child) return
      slot.port = 0
      if (!stopping && distributed) {
        slot.timer = setTimeout(
          () => void spawn(i).catch(() => console.error('Referee restart failed')),
          250,
        )
      }
    })
    try {
      await new Promise((resolve, reject) => {
        const fail = () => reject(Error('Realtime referee failed to start'))
        child.once('error', fail)
        child.once('exit', fail)
        child.on('message', (value) => {
          if (slot.child !== child) return
          if (Number.isInteger(value)) {
            child.off('error', fail)
            child.off('exit', fail)
            slot.port = value
            resolve()
          } else if (distributed && typeof value?.code === 'string') {
            if (value.state) slot.records.set(value.code, value.state)
            else slot.records.delete(value.code)
          }
        })
        if (distributed) child.send([...slot.records.values()])
      })
    } finally {
      clearTimeout(timer)
    }
  }
  async function stop() {
    stopping = true
    for (const s of active) s.destroy()
    await Promise.all(
      slots.map(async (slot) => {
        clearTimeout(slot.timer)
        const child = slot.child
        if (!child || child.exitCode !== null || child.signalCode !== null) return
        const done = once(child, 'exit').catch(() => {})
        if (child.connected) child.send('stop')
        const timeout = setTimeout(() => child.kill(), 4000)
        await done.finally(() => clearTimeout(timeout))
      }),
    )
  }
  try {
    await Promise.all(slots.map((_, i) => spawn(i)))
  } catch (error) {
    await stop()
    throw error
  }
  return {
    // Internal test control, intentionally never available on an HTTP route.
    stats: () => slots.map((s) => ({ online: !!s.port, starts: s.starts, rooms: s.records.size })),
    interrupt: (i) => slots[i]?.child?.kill(),
    stop,
    attach(server) {
      server.on('upgrade', (req, socket, head) => {
        const route = /^\/api\/v1\/player\/rooms\/realtime(?:\?shard=([01]))?$/.exec(req.url)
        const slot = slots[Number(route?.[1] ?? 0)]
        if (
          !route ||
          !slot?.port ||
          !slot.child.connected ||
          req.headers.host !== new URL(origin).host ||
          req.headers.origin !== origin ||
          req.headers.upgrade?.toLowerCase() !== 'websocket' ||
          !req.headers['sec-websocket-key'] ||
          active.size >= 2048
        )
          return socket.destroy()
        active.add(socket)
        const proxy = request({
          hostname: '127.0.0.1',
          port: slot.port,
          path: '/',
          headers: {
            connection: 'Upgrade',
            upgrade: 'websocket',
            origin,
            'sec-websocket-key': req.headers['sec-websocket-key'],
            'sec-websocket-version': '13',
          },
        })
        socket.once('error', () => socket.destroy())
        socket.once('close', () => {
          active.delete(socket)
          proxy.destroy()
        })
        proxy.on('error', () => socket.destroy())
        proxy.on('response', (res) => {
          res.resume()
          socket.destroy()
        })
        proxy.on('upgrade', (res, target, first) => {
          if (socket.destroyed) return target.destroy()
          target.on('error', () => socket.destroy())
          target.on('close', () => socket.destroy())
          socket.once('close', () => target.destroy())
          socket.write(
            'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ' +
              res.headers['sec-websocket-accept'] +
              '\r\n\r\n',
          )
          if (head.length) target.write(head)
          if (first.length) socket.write(first)
          socket.pipe(target).pipe(socket)
        })
        proxy.end()
      })
    },
  }
}
