import type { createCreatorRoutes } from './creator'
import type { Monitor } from '../infrastructure/monitor'
import { promisify } from 'node:util'
import { brotliDecompress, gzip } from 'node:zlib'
import { Hono, type Context } from 'hono'
import type { Directory } from '../modules/catalog/directory'
import { ReleaseCache } from '../infrastructure/release-cache'
import { admission } from '../infrastructure/admission'
import { playerPath, type playerRoutes } from './player'
import { bodyLimit } from 'hono/body-limit'
import { serveStatic } from '@hono/node-server/serve-static'
import { maxArchive } from '@mini/contracts'
import { Problem } from '../modules/publishing/problem'
import { formats } from '../modules/publishing/archive'
import type { Publishing } from '../modules/publishing/service'
import type { OperatorAccess } from '../modules/publishing/access'
import type { LocalStore } from '../infrastructure/local-store'

const decodeFragment = promisify(brotliDecompress)
const gzipFragment = promisify(gzip)

export function applications(
  service: Publishing,
  access: OperatorAccess,
  store: Pick<LocalStore, 'read'>,
  origins: string[],
  features?: ReturnType<typeof playerRoutes>,
  delivery = false,
  directory?: Directory,
  monitor?: Monitor,
  extensions?: ReturnType<typeof createCreatorRoutes> & { login: Hono },
  ipTesting = false,
) {
  const dist =
    import.meta.env.VITE_P50 === '1'
      ? 'dist-p50'
      : import.meta.env.VITE_P39 === '1'
        ? 'dist-p39'
        : import.meta.env.VITE_NEXT === '1'
          ? 'dist-p27'
          : import.meta.env.VITE_MULTIPLAYER === '1'
            ? 'dist-p19'
            : extensions
              ? import.meta.env.VITE_PHASE === 'p20'
                ? 'dist-p20'
                : 'dist-p18'
              : 'dist'
  const [player, admin, cdn, creator] = origins.map((origin, index) => {
    const app = new Hono()
    app.use('*', async (c, next) => {
      if (c.req.header('host') !== new URL(origin).host) throw new Problem('无效的访问地址', 403)
      c.header('Cache-Control', 'no-store')
      if (features && index === 1) c.header('X-FlipPlay-Api', '2')
      if (features?.withChallenge && index === 1) c.header('X-FlipPlay-Challenge', '1')
      c.header('Referrer-Policy', 'no-referrer')
      c.header('X-Content-Type-Options', 'nosniff')
      if (index !== 2)
        c.header(
          'Content-Security-Policy',
          "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; frame-src " + origins[2],
        )
      if (monitor) return monitor.observe(c, next)
      await next()
    })
    app.onError((e, c) => {
      if (e instanceof Problem) return c.json({ error: e.message }, e.status)
      if (e instanceof SyntaxError) return c.json({ error: '请求格式有误' }, 400)
      if (monitor) monitor.alert('service-error')
      else console.error('P1 service error:', e.message)
      return c.json({ error: '服务暂时不可用，请稍后重试' }, 500)
    })
    return app
  })
  const catalogGate = admission(96)
  const searchGate = admission(16)
  const pageGate = admission(32)
  const servePage = async (c: Context, index: boolean) => {
    const { page, source } = await directory!.get(c.req.query(), index)
    c.header('ETag', page.etag)
    c.header('X-FlipPlay-Page', source)
    c.header('Cache-Control', 'private, no-cache, must-revalidate')
    if (c.req.header('if-none-match') === page.etag) return c.body(null, 304)
    c.header('Content-Type', 'application/json; charset=utf-8')
    return c.body(page.text)
  }
  // The public catalogue belongs to the player site in the four-site release.
  for (const app of import.meta.env.VITE_P50 === '1' ? [player] : [player, admin]) {
    for (const path of ['/catalog.json', '/api/v1/catalog'])
      app.use(path, (c, next) => {
        const gate =
          directory && c.req.query('q') !== undefined
            ? searchGate
            : directory && (c.req.query('cursor') !== undefined || c.req.query('ids') !== undefined)
              ? pageGate
              : catalogGate
        return gate(c, next)
      })
    app.get('/api/v1/catalog', async (c) =>
      directory ? servePage(c, false) : c.json(await service.catalog()),
    )
  }
  player.get('/catalog.json', async (c) => {
    if (directory) return servePage(c, true)
    if (!delivery) return c.json({ ...(await service.catalog()), playerApi: features ? 2 : undefined })
    const { text, etag } = await service.playerIndex()
    c.header('ETag', etag)
    c.header('Cache-Control', 'private, no-cache, must-revalidate')
    if (c.req.header('if-none-match') === etag) return c.body(null, 304)
    c.header('Content-Type', 'application/json; charset=utf-8')
    return c.body(text)
  })
  if (features) player.route(playerPath, features.api)
  if (extensions) {
    player.route('/api/v1/channels', extensions.publicApi)
    player.get('/creator', (c) => c.redirect(origins[3] + '/'))
    creator.get('/player', (c) => c.redirect(origins[0] + '/'))
    if (import.meta.env.VITE_P50 === '1')
      creator.use('/', async (c, next) => {
        const invite = c.req.query('playtest')
        if (invite && /^[a-f0-9-]{36}$/.test(invite))
          return c.redirect(origins[0] + '/playtest/?playtest=' + invite)
        await next()
      })
    for (const kind of ['g', 'p'])
      player.get(
        '/' + kind + '/:id',
        serveStatic({ path: './Client/Player/' + dist + '/playback.html' }),
      )
    creator.route(playerPath, extensions.login)
    creator.route('/api/v1/creator', extensions.creator)
    creator.use('*', serveStatic({ root: './Client/Creator/' + dist }))
  }
  player.use('*', serveStatic({ root: './Client/Player/' + dist }))

  const root = '/api/v1/admin'
  if (import.meta.env.VITE_IP_STAGING === '1' && ipTesting && access.stagingAdmin) {
    const account = access.stagingAdmin
    admin.post(root + '/login', bodyLimit({ maxSize: 1024 }), async (c) => {
      if (c.req.header('origin') !== origins[1] || c.req.header('content-type') !== 'application/json')
        throw new Problem('请求来源无效', 403)
      const data = await c.req.json()
      const token = await account.login(data?.username, data?.password)
      return c.json({ token })
    })
    admin.post(root + '/logout', (c) => {
      if (c.req.header('origin') !== origins[1]) throw new Problem('请求来源无效', 403)
      account.logout(c.req.header('authorization'))
      return c.json({ ok: true })
    })
  }
  admin.use(root + '/*', async (c, next) => {
    const origin = c.req.header('origin')
    if (origin && origin !== origins[1]) throw new Problem('来源不可用', 403)
    const actor = access.check(c.req.header('authorization'))
    const path = c.req.path.slice(root.length)
    if (import.meta.env.VITE_NEXT === '1') {
      if (!access.allowed(actor.role, c.req.method, path)) {
        await access.record(actor, path, 403)
        throw new Problem('当前岗位无此操作权限', 403)
      }
      await next()
      if (c.req.method !== 'GET') await access.record(actor, path, c.res.status)
    } else await next()
  })
  if (import.meta.env.VITE_NEXT === '1') {
    admin.get(root + '/audit', async (c) => {
      if (access.check(c.req.header('authorization')).role !== 'operator')
        throw new Problem('仅管理员可查看', 403)
      return c.json({ items: await access.audit() })
    })
    admin.get(root + '/staff', (c) => c.json(access.check(c.req.header('authorization'))))
  }
  if (monitor) admin.get(root + '/status', (c) => c.json(monitor.snapshot()))
  if (features) admin.route(root + '/operations', features.ops)
  admin.get(root + '/games', async (c) => c.json(await service.projects()))
  if (import.meta.env.VITE_P50 === '1') {
    admin.post(root + '/uploads', () => {
      throw new Problem('请通过创作者中心上传游戏包', 403)
    })
  } else
    admin.post(
      root + '/uploads',
      admission(2),
      bodyLimit({ maxSize: maxArchive, onError: (c) => c.json({ error: 'ZIP 超过 32 MiB' }, 413) }),
      async (c) => {
        if (c.req.header('content-type') !== 'application/zip') throw new Problem('请提交 ZIP 文件', 400)
        return c.json(await service.upload(Buffer.from(await c.req.arrayBuffer())))
      },
    )
  if (monitor) admin.use('/api/v1/admin/games/:id/decision', admission(2))
  admin.post('/api/v1/admin/games/:id/decision', bodyLimit({ maxSize: 4096 }), async (c) => {
    const result = await service.decide(c.req.param('id'), await c.req.json())
    directory?.invalidate()
    return c.json(result)
  })
  admin.post('/api/v1/admin/games/:id/:snapshot/preview', async (c) => {
    const { id, snapshot } = c.req.param()
    await service.version(id, snapshot)
    return c.json({ url: origins[2] + '/preview/' + (await access.grant(id, snapshot)) + '/' })
  })
  if (extensions) admin.route(root + '/review', extensions.review)
  admin.use('*', serveStatic({ root: './Admin/' + dist }))

  const cache = delivery ? new ReleaseCache((hash) => store.read(hash, true)) : undefined
  // The plaintext test origin may need to expand up to 8 MiB per fragment.
  cdn.use('*', admission(ipTesting ? 8 : 96))
  cdn.get('*', async (c) => {
    const [, kind, id, key, ...parts] = c.req.path.split('/')
    const preview = kind === 'preview'
    const community = !!extensions && kind === 'community'
    if (!community && !preview && kind !== 'games') throw new Problem('资源不存在', 404)
    const candidate = import.meta.env.VITE_P50 === '1' && preview && id.startsWith('opt-')
    const target = preview && !candidate ? await access.preview(id) : { id, snapshot: key }
    const prefix = preview ? '/preview/' + id + '/' : '/' + kind + '/' + id + '/' + key + '/'
    const path = (preview ? [key, ...parts] : parts).join('/') || 'index.html'
    const { files, approved } = candidate
      ? await service.optimizingFiles(id)
      : community
        ? await extensions!.community(target.id, target.snapshot)
        : !preview && cache
          ? await service.live(target.id, target.snapshot)
          : await service.version(target.id, target.snapshot, !preview)
    if (!Object.hasOwn(files, path)) throw new Problem('资源不存在', 404)
    const source = origins[2] + prefix
    const encoded =
      files[path].br === true ||
      (import.meta.env.VITE_P39 === '1' && /\.wasmbr$/i.test(path)) ||
      (import.meta.env.VITE_P50 === '1' && /\.(?:jsbr|databr)$/i.test(path))
    // Chromium on plain HTTP does not necessarily advertise Brotli. Keep the
    // stored archive and the production delivery path byte-for-byte unchanged.
    const negotiate = ipTesting && encoded
    if (negotiate) c.header('Vary', 'Accept-Encoding')
    const codings = negotiate
      ? (c.req.header('accept-encoding') ?? '')
          .toLowerCase()
          .split(',')
          .map((part) => part.trim().split(/\s*;\s*q\s*=\s*/))
          .filter(([, q = '1']) => Number(q) > 0)
          .map(([coding]) => coding)
      : []
    const expand = negotiate && !codings.includes('br')
    const compress = expand && codings.includes('gzip')
    const sendFile = async (data: Uint8Array<ArrayBuffer>) => {
      if (expand) {
        const bytes = await decodeFragment(data, { maxOutputLength: 8 * 1024 ** 2 })
        if (compress) {
          c.header('Content-Encoding', 'gzip')
          return c.body(new Uint8Array(await gzipFragment(bytes, { level: 3 })))
        }
        return c.body(new Uint8Array(bytes))
      }
      if (encoded) c.header('Content-Encoding', 'br')
      return c.body(data)
    }
    c.header('Content-Type', formats[path.split('.').pop()!.toLowerCase()])
    c.header('Access-Control-Allow-Origin', '*')
    c.header(
      'Content-Security-Policy',
      "sandbox allow-scripts; default-src 'none'; base-uri 'none'; form-action 'none'; script-src " +
        source +
        (extensions ? " 'wasm-unsafe-eval'" : '') +
        '; style-src ' +
        source +
        '; connect-src ' +
        source +
        '; font-src ' +
        source +
        '; img-src ' +
        source +
        '; media-src ' +
        source +
        '; frame-ancestors ' +
        origins[0] +
        ' ' +
        origins[1] +
        (extensions ? ' ' + origins[3] : ''),
    )
    if (!preview) {
      const etag = '"' + files[path].hash + (compress ? '-gzip' : expand ? '-identity' : '') + '"'
      c.header('Cache-Control', 'private, no-cache, must-revalidate')
      c.header('ETag', etag)
      if (c.req.header('if-none-match') === etag) return c.body(null, 304)
      if (cache && approved) {
        const file = cache.get(files[path])
        if (!file) {
          c.header('Retry-After', '1')
          c.header('Cache-Control', 'no-store')
          c.header('Content-Type', 'application/json')
          return c.json({ error: '资源繁忙，请稍后重试' }, 503)
        }
        c.header('X-FlipPlay-Cache', file.source)
        return sendFile(await file.bytes)
      }
    }
    const data = await store.read(files[path].hash, approved)
    return sendFile(new Uint8Array(data))
  })
  return extensions ? [player, admin, cdn, creator] : [player, admin, cdn]
}
