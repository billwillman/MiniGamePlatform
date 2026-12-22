import { assignment } from './rollout.mjs'
import { createServer, request } from 'node:http'
import { once } from 'node:events'

// Dev only. Round-robin across healthy child processes without sticky cookies.
// Retry only a bodyless GET/HEAD if the upstream connection failed before headers.
export async function gateway(
  port,
  nodes,
  rollout,
  sites = 3,
  p20 = false,
  p19 = false,
  p27 = false,
  referee,
  p50 = false,
) {
  const servers = []
  let sequence = 0
  const stop = async () =>
    Promise.all(
      servers.map(
        (server) =>
          new Promise((done) => {
            server.close(done)
            server.closeAllConnections()
          }),
      ),
    )
  try {
    for (let i = 0; i < sites; i++) {
      const server = createServer((req, res) => {
        if (req.headers.host !== '127.0.0.1:' + (port + i)) {
          res.writeHead(403).end()
          return
        }
        if (sites === 4)
          res.setHeader(
            'X-FlipPlay-Lab',
            p50 ? 'P50' : referee ? 'P39' : p27 ? 'P27' : p19 ? 'P19' : p20 ? 'P20' : 'P18',
          )
        if (rollout && !p20) res.setHeader('X-FlipPlay-Lab', 'P10')
        const live = (n) => n?.connected && n.exitCode === null
        const available = (rollout ? nodes.slice(0, 2) : nodes).filter(live)
        const split =
          i === 0 && rollout
            ? assignment(req.method, req.url.split('?')[0], req.headers.cookie, rollout.percent, false)
            : {}
        const first = sequence++ % available.length
        const canary = split.candidate && live(nodes[2])
        if (split.candidate && !canary) rollout.percent = 0
        if (split.cookie) res.setHeader('Set-Cookie', split.cookie)
        delete req.headers['x-flipplay-route']
        const retry =
          ['GET', 'HEAD'].includes(req.method) &&
          !req.headers['content-length'] &&
          !req.headers['transfer-encoding']
        function forward(attempt) {
          if (!available.length || attempt >= available.length) {
            res.writeHead(503, { 'Cache-Control': 'no-store', 'Retry-After': '1' }).end()
            return
          }
          const trial = canary && attempt === -1
          const upstream = trial ? nodes[2] : available[(first + attempt) % available.length]
          const call = request(
            {
              hostname: '127.0.0.1',
              port: upstream.base + i,
              method: req.method,
              path: req.url,
              headers: req.headers,
            },
            (reply) => {
              if (trial && reply.statusCode >= 500) {
                rollout.percent = 0
                if (retry) {
                  reply.resume()
                  forward(0)
                  return
                }
              }
              res.writeHead(reply.statusCode, reply.headers)
              reply.on('error', () => res.destroy())
              reply.pipe(res)
            },
          )
          // SSE uses heartbeat comments and closes with the viewer.
          call.setTimeout(
            p27 &&
              /^\/api\/v1\/player\/rooms\/releases\/[^/]+\/[^/]+\/[a-f0-9]{64}\/[^/]+\/events(?:\?|$)/.test(
                req.url,
              )
              ? 120000
              : 65000,
            () => call.destroy(),
          )
          res.once('close', () => call.destroy())
          call.on('error', () => {
            if (res.destroyed) return
            if (res.headersSent) {
              res.destroy()
              return
            }
            if (trial) rollout.percent = 0
            forward(retry ? attempt + 1 : available.length)
          })
          if (retry) call.end()
          else req.pipe(call)
        }
        forward(canary ? -1 : 0)
      })
      if (i === 0) referee?.attach(server)
      servers.push(server)
      server.listen(port + i, '127.0.0.1')
      await once(server, 'listening')
    }
  } catch (error) {
    await stop()
    throw error
  }
  return stop
}
