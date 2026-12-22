export type Player = { id: string; name: string; email: string }
export type Identity = { player: Player | null; favorites: string[]; needsTestPassword?: boolean }
export type LoginChallenge = {
  id: string
  file: string
  expires: number
  delivery?: 'p9-local' | 'email'
}
export type Reaction = 'like' | 'favorite'
export type Reply = { id: string; author: string; body: string; created: string; reported: boolean }
export type Community = { liked: boolean; likes: number; comments: Reply[] }
export type Save = { revision: number; data: string | null; score: number; updated: string }
export type SaveWrite = Pick<Save, 'revision' | 'data' | 'score'> & { run: string }
export type Activity = 'exposure' | 'swipe' | 'error'
export type GameStats = {
  id: string
  title: string
  pinned: boolean
  views: number
  swipes: number
  plays: number
  millis: number
  finishes: number
  errors: number
  likes: number
  favorites: number
}
export type Review = Pick<Reply, 'id' | 'author' | 'body' | 'created'> & {
  game: string
  reports: number
  hidden: boolean
}
export type Overview = { games: GameStats[]; comments: Review[]; accounts: number }
export type FeedPage = { reasons?: Record<string, string>; ids: string[]; cursor: string | null }
export const validSlot = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(v)
export function validData(value: unknown): value is string {
  if (typeof value !== 'string' || !value.length || value.length > 16384 || value.includes('\0'))
    return false
  try {
    const obj = JSON.parse(value)
    return !!obj && typeof obj === 'object' && !Array.isArray(obj)
  } catch {
    return false
  }
}
