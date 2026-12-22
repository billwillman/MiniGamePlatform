import { msg } from '@mini/web-shared'
import { isCatalog, type Project, type Decision, type ApiError } from '@mini/contracts'
const slot = 'flipplay.operator'
let key = sessionStorage.getItem(slot) ?? ''
const staging = import.meta.env.VITE_IP_STAGING === '1'
export function setKey(value: string) {
  key = value
  if (key) sessionStorage.setItem(slot, key)
  else sessionStorage.removeItem(slot)
}
export const unlocked = () => !!key
export let challengeAvailable = false
export let operationsAvailable = false
export let monitored = false
export let lab = 'P9'
export const player =
  (import.meta.env.VITE_PLAYER_ORIGIN || 'http://127.0.0.1:' + (Number(location.port) - 1)) + '/'
export async function api<T>(
  path: string,
  body?:
    | File
    | Decision
    | import('@mini/contracts').ChannelDecision
    | Record<string, unknown>
    | { on: boolean }
    | { hidden: boolean }
    | null,
): Promise<T> {
  const headers = new Headers()
  const admin = path !== '/catalog'
  const sentKey = key
  if (admin && sentKey && path !== '/login') headers.set('Authorization', 'Bearer ' + sentKey)
  const file = body instanceof File
  if (body) headers.set('Content-Type', file ? 'application/zip' : 'application/json')
  const response = await fetch('/api/v1' + (admin ? '/admin' : '') + path, {
    headers,
    method: body === undefined ? 'GET' : 'POST',
    body: file ? body : body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(file ? 60000 : 10000),
    cache: 'no-store',
    credentials: 'omit',
  }).catch(() => {
    throw Error(msg('请求未完成，请检查连接后刷新重试'))
  })
  lab =
    import.meta.env.VITE_P39 === '1'
      ? 'P39'
      : import.meta.env.VITE_NEXT === '1'
        ? 'P27'
        : import.meta.env.VITE_MULTIPLAYER === '1'
          ? 'P19'
          : import.meta.env.VITE_PHASE === 'p20'
            ? 'P20'
            : import.meta.env.VITE_PHASE === 'p18'
              ? 'P18'
              : response.headers.get('x-flipplay-lab') === 'P10'
                ? 'P10'
                : 'P9'
  monitored = response.headers.has('x-flipplay-instance')
  challengeAvailable = response.headers.get('x-flipplay-challenge') === '1'
  operationsAvailable = response.headers.get('x-flipplay-api') === '2'
  if (!response.ok) {
    if (
      import.meta.env.VITE_P50 === '1' &&
      response.status === 401 &&
      sentKey &&
      key === sentKey &&
      admin &&
      path !== '/login'
    ) {
      setKey('')
      window.dispatchEvent(new Event('admin-expired'))
    }
    const data: ApiError = await response.json().catch(() => ({ error: msg('请求失败，请刷新后重试') }))
    throw Error(msg(data.error || '请求失败，请刷新后重试'))
  }
  return response.json()
}
export async function signOut() {
  const revoke = staging && key.startsWith('adm_') ? api('/logout', {}) : undefined
  setKey('')
  await revoke
}
export async function library(): Promise<Project[]> {
  if (key) return api('/games')
  if (import.meta.env.VITE_P50 === '1') return []
  const catalog = await api('/catalog')
  if (!isCatalog(catalog)) throw Error(msg('无法读取游戏库'))
  return catalog.games.map((g) => ({
    id: g.manifest.id,
    live: g.snapshot,
    revision: 0,
    versions: [{ ...g, approved: true }],
  }))
}
export const upload = (file: File) =>
  api<{ id: string; number: number; duplicate: boolean }>('/uploads', file)
export const preview = (id: string, snapshot: string) =>
  api<{ url: string }>('/games/' + id + '/' + snapshot + '/preview', null)
export const decide = (id: string, decision: Decision) => api('/games/' + id + '/decision', decision)
