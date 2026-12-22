import { assignment } from './rollout.mjs'
// Bind this Worker to the three proxied public hostnames, with upstream cache bypass.
// A cached release is useful only after a successful, current ETag check at the origin.
export async function distribute(request, cache, upstream, defer) {
  const { pathname, search } = new URL(request.url)
  const asset = /^\/assets\/[\w.-]+-[\w-]{8,}\.(css|js)$/.test(pathname)
  const game = /^\/games\/[a-z0-9-]+\/[a-f0-9]{64}\/[\w./-]*$/.test(pathname)
  if (
    request.method !== 'GET' ||
    (!asset && !game) ||
    search ||
    request.headers.has('Range') ||
    request.headers.has('Authorization')
  )
    return upstream(request)
  const key = new Request(request.url)
  const hit = await cache.match(key).catch(() => undefined)
  function client(stored, revalidated) {
    const headers = new Headers(stored.headers)
    headers.set(
      'Cache-Control',
      game ? 'private, no-cache, must-revalidate' : 'public, max-age=31536000, immutable',
    )
    headers.set('X-FlipPlay-Edge', revalidated ? 'validated' : 'cached')
    if (revalidated) {
      for (const name of [
        'Content-Security-Policy',
        'X-FlipPlay-Instance',
        'Access-Control-Allow-Origin',
      ]) {
        const value = revalidated.headers.get(name)
        if (value) headers.set(name, value)
      }
    }
    if (headers.has('ETag') && request.headers.get('If-None-Match') === headers.get('ETag')) {
      headers.delete('Content-Length')
      return new Response(null, { status: 304, headers })
    }
    return new Response(stored.body, { headers })
  }
  if (asset && hit) return client(hit)
  const etag = hit?.headers.get('ETag')
  const headers = new Headers(request.headers)
  if (game && etag) headers.set('If-None-Match', etag)
  const origin = await upstream(new Request(request, { headers }))
  if (game && hit && etag && origin.status === 304 && origin.headers.get('ETag') === etag)
    return client(hit, origin)
  if (
    origin.status !== 200 ||
    origin.headers.has('set-cookie') ||
    (game && !/^"[a-f0-9]{64}"$/.test(origin.headers.get('ETag') || ''))
  )
    return origin
  const copy = origin.clone()
  const stored = new Response(copy.body, copy)
  stored.headers.set('Cache-Control', 'public, max-age=3600')
  defer(cache.put(key, stored).catch(() => {}))
  return origin
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const split =
      url.hostname === env.PLAYER_HOST
        ? assignment(request.method, url.pathname, request.headers.get('Cookie'), env.CANARY_PERCENT)
        : {}
    const headers = new Headers(request.headers)
    headers.delete('X-FlipPlay-Route')
    if (split.candidate) headers.set('X-FlipPlay-Route', 'canary')
    const response = await distribute(
      new Request(request, { headers }),
      caches.default,
      (r) => fetch(r, { cache: 'no-store', redirect: 'manual' }),
      (task) => ctx.waitUntil(task),
    )
    if (!split.cookie) return response
    const copy = new Response(response.body, response)
    copy.headers.append('Set-Cookie', split.cookie)
    return copy
  },
}
