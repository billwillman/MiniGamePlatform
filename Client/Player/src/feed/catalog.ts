import { fetchIndex } from '../cache/catalog'
import {
  isId,
  isManifest,
  isCatalog,
  type DirectoryPage,
  type Release,
  type GameManifest,
} from '@mini/contracts'
import { gameRoot, locale } from '@mini/web-shared'
import { localizeGame } from '@mini/contracts'
export type Game = GameManifest & { url: string; cover: string; snapshot?: string; bytes?: number }
export let online = false
export let delivery = false
export let graphics = false
export let career = false
export let challenge = false
export let recent = false
export let directory: DirectoryPage | undefined
export function released({ manifest, snapshot, bytes }: Release): Game {
  const url = gameRoot(manifest.id, snapshot, 2)
  if (import.meta.env.VITE_NEXT === '1') manifest = localizeGame(manifest, locale)
  return { ...manifest, snapshot, bytes, url, cover: url + 'cover.png' }
}
let prepared: { source: object; games: Game[] } | undefined
const base = new URL(
  import.meta.env.VITE_GAME_ORIGIN || 'http://127.0.0.1:' + (Number(location.port) + 1),
)
async function json(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(6000), credentials: 'omit' })
  if (!res.ok) throw Error('Catalog request failed')
  return res.json()
}
export async function catalog(): Promise<Game[]> {
  const ids: unknown = await fetchIndex()
  if (prepared && prepared.source === ids) return prepared.games
  if (isCatalog(ids)) {
    online = ids.playerApi === 2
    delivery = online && ids.delivery === 1
    graphics = ids.graphics === 1
    career = ids.career === 1
    challenge = ids.challenge === 1
    recent = ids.recent === 1
    directory = ids.directory
    const games = ids.games.map(released)
    prepared = delivery ? { source: ids, games } : undefined
    return games
  }
  if (!Array.isArray(ids) || !ids.every(isId) || new Set(ids).size !== ids.length)
    throw Error('Invalid IDs')
  const rows = await Promise.allSettled(
    ids.map(async (id) => {
      const url = new URL(id + '/', base).href
      const m: unknown = await json(url + 'game.json')
      if (!isManifest(m) || m.id !== id) throw Error('Invalid manifest')
      return { ...m, url, cover: url + 'cover.png' }
    }),
  )
  const valid = rows.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  if (!valid.length) throw Error('No available games')
  return valid
}
