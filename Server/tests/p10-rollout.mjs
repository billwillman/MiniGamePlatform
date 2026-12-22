import assert from 'node:assert/strict'
import worker from '../deploy/edge.mjs'

// Exercise the Worker entry without contacting any public host.
export async function verifyRollout() {
  const original = globalThis.fetch
  const previous = globalThis.caches
  globalThis.caches = { default: {} }
  try {
    const env = { PLAYER_HOST: 'play.staging.example', CANARY_PERCENT: '5' }
    for (const [host, method, path, expected] of [
      ['play', 'GET', '/api/v1/player/me', true],
      ['play', 'GET', '/api/v1/player/leaderboards/webgl?snapshot=1', true],
      ['play', 'POST', '/api/v1/player/games/webgl/saves/auto', false],
      ['play', 'GET', '/api/v1/player/feed', false],
      ['admin', 'GET', '/api/v1/admin/status', false],
      ['games', 'GET', '/preview/123', false],
    ]) {
      let calls = 0
      globalThis.fetch = async (req) => {
        calls++
        assert.equal(req.headers.get('X-FlipPlay-Route'), expected ? 'canary' : null)
        if (method === 'POST') assert.equal(await req.text(), 'write')
        return new Response('ok')
      }
      await worker.fetch(
        new Request('https://' + host + '.staging.example' + path, {
          method,
          headers: { Cookie: '__Host-fp-bucket=0', 'X-FlipPlay-Route': 'canary' },
          body: method === 'POST' ? 'write' : undefined,
        }),
        env,
        {},
      )
      assert.equal(calls, 1)
    }
    globalThis.fetch = async () => new Response('ok')
    const r = await worker.fetch(new Request('https://play.staging.example/api/v1/player/me'), env, {})
    assert.match(
      r.headers.get('set-cookie'),
      /^__Host-fp-bucket=\d+; Path=\/; Max-Age=86400; HttpOnly; SameSite=Strict; Secure$/,
    )
    console.log(
      'PASS Worker domain isolation, route header replacement, secure bucket, write forwarded once',
    )
  } finally {
    globalThis.fetch = original
    if (previous === undefined) delete globalThis.caches
    else globalThis.caches = previous
  }
}
