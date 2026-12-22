import { catalogPageSize, isCatalog, type Release } from './publishing'

export const recentLimit = catalogPageSize
export type RecentRelease = Release & {
  playedAt: number
  revision: string
  score: number | null
}
export type RecentPage = { version: 1; games: RecentRelease[] }
export const validRecentRevision = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value)

export function isRecentPage(input: unknown): input is RecentPage {
  if (!isCatalog(input) || input.games.length > recentLimit) return false
  return input.games.every((row) => {
    const item = row as RecentRelease
    return (
      Number.isSafeInteger(item.playedAt) &&
      item.playedAt > 0 &&
      item.playedAt <= 8640000000000000 &&
      validRecentRevision(item.revision) &&
      (item.score === null || (Number.isSafeInteger(item.score) && item.score >= 0))
    )
  })
}
