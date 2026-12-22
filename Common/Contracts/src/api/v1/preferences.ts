export type Preferences = {
  enabled: boolean
  genres: string[]
  choices: string[]
  muted: { id: string; title: string }[]
}
export type QualityRow = {
  id: string
  title: string
  plays: number
  views: number
  likes: number
  favorites: number
  errors: number
  finishes: number
  millis: number
  week: number
  previous: number
  muted: number
  quality: number
}
export type Analysis = { at: number; games: QualityRow[] }
