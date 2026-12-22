export * from './runtime/game-session'
export * from './audio/sound'

export function gameRoot(id: string, snapshot: string, offset: number) {
  const base = import.meta.env.VITE_GAME_ORIGIN || 'http://127.0.0.1:' + (Number(location.port) + offset)
  return new URL('/games/' + id + '/' + snapshot + '/', base).href
}
export * from './i18n/locale'
export * from './i18n/product'
export * from './runtime/trial-report'
export * from './runtime/device-bridge'
export { requestId } from './runtime/request-id'
export { copyText } from './runtime/clipboard'
export { testLogin } from './runtime/test-login'
