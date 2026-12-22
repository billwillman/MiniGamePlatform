import { isManifest, type GameManifest } from '../../manifest/v1/manifest'
export const maxArchive = 32 * 1024 * 1024
export type Release = {
  manifest: GameManifest
  snapshot: string
  number: number
  bytes: number
  created: string
}
export const catalogPageSize = 24
export const catalogQueryLength = 48
export type DirectoryPage = { revision: string; next: string | null }
export type Catalog = {
  version: 1
  games: Release[]
  playerApi?: 2
  delivery?: 1
  graphics?: 1
  recent?: 1
  challenge?: 1
  career?: 1
  directory?: DirectoryPage
}
export type Version = Release & { approved: boolean }
export const audienceRatings = ['all', '7+', '12+', '16+', '18+'] as const
export const contentLabels = ['flashes', 'violence', 'fear', 'chat', 'purchases', 'language'] as const
export type ContentInfo = {
  rating?: (typeof audienceRatings)[number]
  labels?: (typeof contentLabels)[number][]
  translations?: Partial<Record<'ja' | 'en', { description: string; notes: string }>>
}
export type ReviewRound = {
  revision: number
  number: number
  snapshot: string
  stamp: number
  state: 'open' | 'answered' | 'appealed' | 'waived' | 'submitted' | 'approved' | 'returned'
  issues: string[]
  replies: Record<string, string>
  generation: number
  appeal: string
  finding: string
  candidate: string | null
  changed: string
}
export type ReturnCohort = {
  level: string
  players: number
  day: number
  week: number
  dayLost: number
  weekLost: number
}
export type GameMetadata = ContentInfo & {
  description: string
  notes: string
  cover: string
  trailer: string
}
export type ChannelRelease = Release & { metadata: GameMetadata }
export type ChannelState = {
  appeal?: string | null
  community: string | null
  pending: string | null
  blocked: boolean
}
export type Project = {
  id: string
  live: string | null
  revision: number
  versions: Version[]
  channels?: ChannelState
}
export type EngineOptimization = {
  source: string
  engine: 'unity' | 'godot'
  state: 'queued' | 'working' | 'testing' | 'done' | 'failed'
  reason: string | null
  baseline: number | null
  optimized: number | null
  parts: number | null
  result: string | null
  number: number | null
}
export type CreatorVersion = Version & {
  optimization?: EngineOptimization
  metadata: GameMetadata
  published: boolean
  rejection: string
}
export type CreatorProject = Omit<Project, 'versions' | 'channels'> & {
  versions: CreatorVersion[]
  channels: ChannelState
  more: boolean
}
export type VersionDiff = {
  added: string[]
  removed: string[]
  changed: string[]
  byteDelta: number
  from: number
  to: number
  fields: string[]
}
export type ChannelAction =
  | 'community'
  | 'withdraw'
  | 'submit'
  | 'cancel'
  | 'approve'
  | 'reject'
  | 'unlist'
  | 'rollback'
  | 'block'
  | 'restore'
export type ChannelDecision = {
  issues?: string[]
  action: ChannelAction
  revision: number
  snapshot: string
  reason?: string
}
export type Decision = {
  action: 'publish' | 'rollback' | 'unpublish'
  snapshot: string
  revision: number
  reviewed?: boolean
}
export type ApiError = { error: string }
export function isCatalog(input: unknown): input is Catalog {
  const c = input as Catalog | undefined
  return (
    c?.version === 1 &&
    Array.isArray(c.games) &&
    (c.career === undefined || c.career === 1) &&
    (c.challenge === undefined || c.challenge === 1) &&
    (c.recent === undefined || c.recent === 1) &&
    (c.graphics === undefined || c.graphics === 1) &&
    (c.directory === undefined ||
      (!!c.directory &&
        typeof c.directory.revision === 'string' &&
        /^\d+$/.test(c.directory.revision) &&
        (c.directory.next === null ||
          (typeof c.directory.next === 'string' && c.directory.next.length <= 128)) &&
        c.games.length <= catalogPageSize)) &&
    c.games.every(
      (g) =>
        isManifest(g?.manifest) &&
        typeof g.snapshot === 'string' &&
        /^[a-f0-9]{64}$/.test(g.snapshot) &&
        Number.isSafeInteger(g.number) &&
        Number.isSafeInteger(g.bytes) &&
        typeof g.created === 'string',
    ) &&
    new Set(c.games.map((g) => g.manifest.id)).size === c.games.length
  )
}
export function isDecision(input: unknown): input is Decision {
  const d = input as Decision | undefined
  return (
    !!d &&
    ['publish', 'rollback', 'unpublish'].includes(d.action) &&
    Number.isSafeInteger(d.revision) &&
    typeof d.snapshot === 'string' &&
    /^[a-f0-9]{64}$/.test(d.snapshot) &&
    (d.action !== 'publish' || d.reviewed === true)
  )
}
