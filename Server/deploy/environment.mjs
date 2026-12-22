import { isIPv4 } from 'node:net'

// --local is the only entry point allowed to start the development database.
export function runtimeMode(local = false, value = process.env.APP_ENV) {
  const mode = value ?? (local ? 'development' : 'production')
  if (local ? mode !== 'development' : mode !== 'production' && mode !== 'staging')
    throw Error('Invalid APP_ENV for this entry point')
  return mode
}

export function stagingOrigins(ip = process.env.STAGING_IP) {
  if (!ip || !isIPv4(ip) || /^(0|127)\./.test(ip) || Number(ip.split('.')[0]) >= 224)
    throw Error('Invalid STAGING_IP: use a single unicast IPv4 address')
  return [6500, 6501, 6502, 6503].map((port) => 'http://' + ip + ':' + port)
}

export function checkTestDatabase(url) {
  if (!['db', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/flipplay_test')
    throw Error('Invalid staging database: use the isolated flipplay_test database')
}

export function configureBuild(env, allowStaging) {
  const mode =
    env.APP_ENV ?? (env.VITE_PLAYER_ORIGIN || env.VITE_GAME_ORIGIN ? 'production' : 'development')
  const configured = [env.VITE_PLAYER_ORIGIN || '', env.VITE_GAME_ORIGIN || '']
  if (mode === 'development' && configured.every((v) => !v)) return configured
  if (mode === 'staging' && allowStaging) {
    const [player, , game] = stagingOrigins(env.STAGING_IP || '')
    if (configured.some((v, i) => v && v !== [player, game][i]))
      throw Error('Invalid staging origin override')
    env.VITE_PLAYER_ORIGIN = player
    env.VITE_GAME_ORIGIN = game
    return [player, game]
  }
  if (
    mode !== 'production' ||
    new Set(configured).size !== 2 ||
    configured.some((v) => !v.startsWith('https://') || new URL(v).origin !== v)
  )
    throw Error('Invalid APP_ENV or public origins: production requires two distinct HTTPS origins')
  return configured
}
