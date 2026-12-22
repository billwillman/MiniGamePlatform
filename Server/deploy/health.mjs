import { stagingOrigins } from './environment.mjs'
import { request } from 'node:http'

const service = process.argv[2]
function check(port, host) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: '/readyz',
        headers: { Host: host },
        signal: AbortSignal.timeout(4200),
      },
      (res) => {
        res.resume()
        if (res.statusCode === 200) resolve()
        else reject(Error('Not ready'))
      },
    )
    req.on('error', reject)
    req.end()
  })
}
try {
  if (service === 'api') {
    const port = Number(process.env.P9_LISTEN_PORT || 5390)
    const origins = process.env.APP_ENV === 'staging' ? stagingOrigins() : null
    await Promise.all(
      ['PLAYER', 'ADMIN', 'GAME', 'CREATOR'].map((kind, i) =>
        check(port + i, new URL(origins?.[i] ?? process.env['P9_' + kind + '_ORIGIN']).host),
      ),
    )
  } else if (service === 'realtime' || service === 'optimizer') {
    await check(service === 'realtime' ? 5394 : 5395, '127.0.0.1')
  } else throw Error('Unknown service')
} catch {
  console.error('Readiness failed', service)
  process.exitCode = 1
}
