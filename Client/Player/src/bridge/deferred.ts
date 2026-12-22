import { requestId as newRequestId } from '@mini/web-shared'
import { api, ApiError } from '../features/player-api'
import { isId, type PlatformRequest, type Save } from '@mini/contracts'
const ownerKey = 'flipplay.owner.v2'
const queueKey = 'flipplay.delayed.v2.'
const bestKey = 'flipplay.localbest.v2.'
const maxPending = 32
const day = 24 * 60 * 60 * 1000
type Deferred = {
  actor: string
  game: string
  run: string
  ruleVersion: number
  snapshot: string
  created: number
  conflict?: boolean
  request?: PlatformRequest
  save?: { score: number; data: string | null; revision: number }
}
const list = (prefix: string) => {
  const keys: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(prefix)) keys.push(key)
    }
  } catch {}
  return keys
}
export function remembered() {
  try {
    return localStorage.getItem(ownerKey) || 'guest'
  } catch {
    return 'guest'
  }
}
function personal(actor: string) {
  const prefix = bestKey + actor + '.'
  return list(prefix)
    .map((key) => ({ key, game: key.slice(prefix.length), score: Number(localStorage.getItem(key)) }))
    .filter((x) => Number.isSafeInteger(x.score) && x.score >= 0)
}
export function bests(actor: string) {
  return personal(actor || 'guest')
}
export function keepBest(actor: string, game: string, score: number) {
  if (!actor || !Number.isSafeInteger(score) || score < 0) return
  try {
    const key = bestKey + actor + '.' + game
    const old = Number(localStorage.getItem(key) ?? -1)
    if (score > old) {
      if (old < 0 && list(bestKey).length >= 128) return
      localStorage.setItem(key, String(score))
    }
  } catch {}
}
export function mergeGuest(actor: string) {
  if (!actor || actor === 'guest' || remembered() !== actor) return
  for (const item of personal('guest')) {
    const old = localStorage.getItem(item.key)
    if (old === null || Number(old) !== item.score) continue
    keepBest(actor, item.game, item.score)
    if (
      Number(localStorage.getItem(bestKey + actor + '.' + item.game) ?? -1) >= item.score &&
      localStorage.getItem(item.key) === old
    )
      localStorage.removeItem(item.key)
  }
}
export function postpone(data: Omit<Deferred, 'created'>) {
  if (!data.actor || !isId(data.game) || !data.run || !data.snapshot) return false
  const key = queueKey + data.actor + '.' + data.run + '.' + (data.save ? 'save' : newRequestId())
  try {
    const old = localStorage.getItem(key)
    if (!old && list(queueKey).length >= maxPending) return false
    if (old && JSON.parse(old).conflict) return false
    localStorage.setItem(key, JSON.stringify({ ...data, created: Date.now() }))
    return true
  } catch {
    return false
  }
}
export function pending(actor: string) {
  const entries: { key: string; raw: string; item: Deferred }[] = []
  if (!actor) return entries
  for (const key of list(queueKey + actor + '.')) {
    try {
      const raw = localStorage.getItem(key)!
      const item = JSON.parse(raw) as Deferred
      if (
        item.actor !== actor ||
        !isId(item.game) ||
        !Number.isSafeInteger(item.created) ||
        Date.now() - item.created >= day
      ) {
        localStorage.removeItem(key)
        continue
      }
      entries.push({ key, raw, item })
    } catch {}
  }
  return entries.sort((a, b) => a.item.created - b.item.created)
}
const flushing = new Map<string, Promise<void>>()
export const saveReceipts = new Map<string, (save: Save) => void>()
export function flushDelayed(actor: string) {
  const inflight = flushing.get(actor)
  if (inflight) return inflight
  async function drain() {
    for (const { key, item, raw } of pending(actor)) {
      if (item.conflict) continue
      if (remembered() !== actor || !navigator.onLine) return
      try {
        if (localStorage.getItem(key) !== raw) continue
        const save = !!item.save
        const payload = {
          ...item.save,
          request: item.request,
          snapshot: item.snapshot,
          run: item.run,
          ruleVersion: item.ruleVersion,
          replay: true,
        }
        const result = await api<Save>(
          save ? '/games/' + item.game + '/saves/auto' : '/platform/' + item.game,
          payload,
          actor,
          false,
          4500,
        )
        if (save) saveReceipts.get(item.run)?.(result)
        if (localStorage.getItem(key) === raw) localStorage.removeItem(key)
      } catch (e) {
        if (!(e instanceof ApiError) || ![400, 403, 404, 409, 422].includes(e.status)) break
        if (localStorage.getItem(key) === raw)
          localStorage.setItem(key, JSON.stringify({ ...item, conflict: true }))
      }
    }
  }
  const flight = (navigator.locks ? navigator.locks.request(queueKey + actor, drain) : drain())
    .then(() => {})
    .catch(() => {})
    .finally(() => flushing.delete(actor))
  flushing.set(actor, flight)
  return flight
}
export function beginSync(actor: string) {
  try {
    if (actor) localStorage.setItem(ownerKey, actor)
    else localStorage.removeItem(ownerKey)
    for (const key of list(queueKey)) {
      try {
        const item = JSON.parse(localStorage.getItem(key)!)
        if (!Number.isSafeInteger(item?.created) || Date.now() - item.created >= day)
          localStorage.removeItem(key)
      } catch (error) {
        if (error instanceof SyntaxError) localStorage.removeItem(key)
      }
    }
  } catch {}
  if (!actor) return
  const retry = () => {
    if (navigator.onLine && !document.hidden) void flushDelayed(actor)
  }
  retry()
  window.addEventListener('online', retry)
  document.addEventListener('visibilitychange', retry)
}
