import { wishRoutes } from './wishes'
import { identityRoutes } from './identity'
import type { Access } from '../modules/accounts/access'
import { profileRoutes } from './profiles'
import { communityRoutes } from './community'
import { platformRoutes } from './platform'
import { preferencesRoutes } from './preferences'
import { Careers } from '../modules/leaderboard/career'
import { Challenges } from '../modules/leaderboard/challenge'
import { admission } from '../infrastructure/admission'
import { Hono, type Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { bodyLimit } from 'hono/body-limit'
import type { Database } from '../infrastructure/database'
import { Accounts, ttl } from '../modules/accounts/accounts'
import type { StagingPasswords } from '../modules/accounts/staging-passwords'
import { Progress } from '../modules/saves/progress'
import { Social } from '../modules/social/community'
import { ActivityLog } from '../modules/feed/activity'
import { Recommendations } from '../modules/feed/recommend'
import { RecentGames } from '../modules/feed/recent'
import { Problem } from '../modules/publishing/problem'
import type { MailDelivery } from '../infrastructure/local-mail'

export const playerPath = '/api/v1/player'
export function playerRoutes(
  db: Database,
  mail: MailDelivery | null,
  origin: string,
  withRecent = false,
  withChallenge = false,
  withCareer = false,
  shared = false,
  access?: Access,
  creator = false,
  passwords?: StagingPasswords,
) {
  const accounts = new Accounts(db, mail),
    saves = new Progress(db),
    community = new Social(db, !!access),
    log = new ActivityLog(db),
    feed = new Recommendations(db, !!access)
  const api = new Hono(),
    ops = new Hono()
  const cookiePath = creator ? '/api/v1' : playerPath
  const cookie = 'flipplay_' + new URL(origin).port
  const token = (c: Context) => getCookie(c, cookie) ?? ''
  const user = async (c: Context, required = false) => {
    const player = await accounts.user(token(c), creator)
    if (!player && required) throw new Problem('请先登录后重试', 401)
    const expected = c.req.header('x-player')
    if (expected !== undefined && expected !== (player?.id ?? 'guest'))
      throw new Problem('登录状态已变化，请刷新页面', 401)
    return player?.id ?? ''
  }
  async function body(c: Context) {
    const value = await c.req.json()
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Problem('无效的请求内容', 400)
    return value
  }
  const background = admission(32),
    recentGate = admission(32),
    careerRead = admission(24),
    boardRead = admission(48),
    boardWrite = admission(32),
    interactive = admission(64),
    critical = admission(48)
  api.use('*', (c, next) => {
    const path = c.req.path
    if (withCareer && path.endsWith('/career')) return careerRead(c, next)
    if (withChallenge && path.includes('/leaderboards/'))
      return (c.req.method === 'GET' ? boardRead : boardWrite)(c, next)
    const gate =
      withRecent && (path.endsWith('/recent') || path.endsWith('/recent/hide'))
        ? recentGate
        : path.endsWith('/events') || path.endsWith('/feed')
          ? background
          : path.includes('/saves/') || path.endsWith('/login') || path.endsWith('/code')
            ? critical
            : interactive
    return gate(c, next)
  })
  api.use('*', bodyLimit({ maxSize: 65536, onError: (c) => c.json({ error: '请求内容过大' }, 413) }))
  api.use('*', async (c, next) => {
    const from = c.req.header('origin')
    if (
      (from && from !== origin) ||
      (c.req.method !== 'GET' && c.req.header('content-type') !== 'application/json')
    )
      throw new Problem('请求来源无效', 403)
    await next()
  })
  async function signedIn(c: Context, key: string) {
    const identity = await accounts.identity(key, creator)
    if (creator && !identity.player) throw new Problem('创作者权限已暂停', 403)
    setCookie(c, cookie, key, {
      httpOnly: true,
      secure: origin.startsWith('https:'),
      sameSite: 'Strict',
      path: cookiePath,
      maxAge: ttl,
    })
    return c.json(identity)
  }
  if (import.meta.env.VITE_IP_STAGING === '1' && passwords) {
    for (const action of ['login', 'register', 'setup'] as const) {
      if (creator && action !== 'login') continue
      api.post('/' + action, async (c) => {
        const { email, password } = await body(c)
        const current = action === 'setup' ? await user(c, true) : undefined
        const key = await passwords.authenticate(action, email, password, token(c), current, creator)
        return signedIn(c, key)
      })
    }
  } else {
    api.post('/code', async (c) => c.json(await accounts.request((await body(c)).email)))
    api.post('/login', async (c) => {
      const { id, code } = await body(c)
      return signedIn(c, await accounts.login(id, code, token(c), creator))
    })
  }
  api.post('/logout', async (c) => {
    await user(c)
    await accounts.logout(token(c), creator)
    deleteCookie(c, cookie, { path: cookiePath })
    return c.json({ ok: true })
  })
  api.get('/me', async (c) => {
    const identity = await accounts.identity(token(c), creator)
    if (creator) {
      if (!identity.player && token(c)) deleteCookie(c, cookie, { path: cookiePath })
      return c.json(identity)
    }
    if (import.meta.env.VITE_IP_STAGING === '1' && passwords && identity.player)
      identity.needsTestPassword = await passwords.needsPassword(identity.player.id)
    return c.json(identity)
  })
  if (creator) return { api, ops, withChallenge }
  const profiles = access ? profileRoutes(db, access) : undefined
  if (profiles) {
    api.route('/', profiles.api)
  }
  if (withChallenge) {
    const careers = withCareer ? new Careers(db) : undefined
    if (careers)
      api.get('/career', async (c) => {
        const owner = await user(c, true)
        c.header('Cache-Control', 'private, no-store')
        return c.json(await careers.read(owner))
      })
    const boards = new Challenges(db, careers, shared)
    const route = '/leaderboards/:game'
    api.get(route, async (c) => {
      c.header('Cache-Control', 'private, no-store')
      const result = await boards.read(c.req.param('game'), c.req.query('snapshot'), await user(c))
      c.header('X-FlipPlay-Board', result.source)
      return c.json(result.board)
    })
    api.post('/leaderboards/:game/start', async (c) => {
      const owner = await user(c, true)
      return c.json(await boards.start(c.req.param('game'), (await body(c)).snapshot, owner))
    })
    api.post('/leaderboards/:game/finish', async (c) => {
      const owner = await user(c, true)
      const { snapshot, attempt, score } = await body(c)
      return c.json(await boards.finish(c.req.param('game'), snapshot, owner, attempt, score))
    })
  }
  if (withRecent) {
    const recent = new RecentGames(db)
    api.get('/recent', async (c) => c.json(await recent.read(await user(c, true))))
    api.post('/recent/hide', async (c) => {
      const actor = await user(c, true)
      const { game, revision } = await body(c)
      await recent.hide(actor, game, revision)
      return c.json({ ok: true })
    })
  }
  api.get('/feed', async (c) => {
    const actor = await user(c)
    const limit = Number(c.req.query('limit') ?? 20)
    if (c.req.query('head') === '1' && !c.req.query('cursor'))
      return c.json(await feed.head(actor, limit))
    return c.json(await feed.page(actor, c.req.query('cursor'), limit))
  })
  api.use('/games/:game/*', async (c, next) => {
    if (!c.req.path.endsWith('/runs')) await log.live(c.req.param('game')!)
    await next()
  })
  api.get('/games/:game/community', async (c) =>
    c.json(await community.read(c.req.param('game'), await user(c))),
  )
  api.post('/games/:game/reactions', async (c) => {
    const { kind, on } = await body(c)
    await community.react(c.req.param('game'), await user(c, true), kind, on)
    return c.json({ ok: true })
  })
  api.post('/games/:game/comments', async (c) => {
    await community.comment(c.req.param('game'), await user(c, true), (await body(c)).body)
    return c.json({ ok: true })
  })
  api.post('/games/:game/comments/:id/report', async (c) => {
    await community.report(c.req.param('game'), await user(c, true), c.req.param('id'))
    return c.json({ ok: true })
  })
  api.get('/games/:game/saves/:slot', async (c) =>
    c.json(await saves.read(await user(c, true), c.req.param('game'), c.req.param('slot'))),
  )
  api.post('/games/:game/saves/:slot', async (c) =>
    c.json(
      await saves.write(await user(c, true), c.req.param('game'), c.req.param('slot'), await body(c)),
    ),
  )
  api.post('/games/:game/events', async (c) => {
    const { card, kind } = await body(c)
    await log.mark(c.req.param('game'), card, kind)
    return c.json({ ok: true })
  })
  api.post('/games/:game/runs', async (c) =>
    c.json(await log.start(c.req.param('game'), (await user(c)) || null, (await body(c)).snapshot)),
  )
  api.post('/runs/:id', async (c) => {
    const { millis, finished } = await body(c)
    await log.record(c.req.param('id'), (await user(c)) || null, millis, finished)
    return c.json({ ok: true })
  })
  ops.use('*', bodyLimit({ maxSize: 4096 }))
  ops.get('/overview', async (c) =>
    c.json({ ...(await log.stats()), comments: await community.reviews() }),
  )
  ops.post('/comments/:id', async (c) => {
    await community.moderate(c.req.param('id'), (await body(c)).hidden)
    return c.json({ ok: true })
  })
  ops.post('/pins/:game', async (c) => {
    await log.pin(c.req.param('game'), (await body(c)).on)
    return c.json({ ok: true })
  })
  if (access) {
    if (import.meta.env.VITE_PHASE === 'p20') {
      const wishes = wishRoutes(db, access)
      api.route('/wishes', wishes.api)
      ops.route('/wishes', wishes.ops)
    }
    const social = communityRoutes(db, access),
      prefs = preferencesRoutes(db, access)
    api.route('/social', social.api)
    if (import.meta.env.VITE_P50 === '1')
      api.route(
        '/identity',
        identityRoutes(db, access, token, ['localhost', '127.0.0.1'].includes(new URL(origin).hostname)),
      )
    api.route('/platform', platformRoutes(db, access))
    api.route('/', prefs.api)
    ops.route('/', profiles!.ops)
    ops.route('/social', social.ops)
    ops.route('/', prefs.ops)
  }
  return { api, ops, withChallenge }
}
