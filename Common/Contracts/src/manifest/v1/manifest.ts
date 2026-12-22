export const renderers = ['webgpu', 'webgl2', 'webgl', 'canvas2d'] as const
export type Renderer = (typeof renderers)[number]
export type Preference = 'auto' | Renderer
export function isRenderer(value: unknown): value is Renderer {
  return renderers.some((k) => k === value)
}
export function isPreference(value: unknown): value is Preference {
  return value === 'auto' || isRenderer(value)
}
export type ChallengeRules = { durationMs: number; maxScore: number }
type NamedRule = { id: string; title: string }
export type PlatformBoard = NamedRule & { order: 'asc' | 'desc'; maxScore: number }
export type PlatformRules = {
  version: 2
  ruleVersion?: number
  boards: PlatformBoard[]
  achievements: (NamedRule & { threshold: number } & (
      | { kind?: 'best'; board: string }
      | { kind: 'clears' | 'attempts'; level: string }
      | { kind: 'event' | 'count' | 'collect' }
    ))[]
  levels: NamedRule[]
  gamepad?: boolean
}
export function validDuration(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 5000 && Number(value) <= 180000
}
function validRules(value: unknown) {
  const rules = value as ChallengeRules | null
  return (
    validDuration(rules?.durationMs) &&
    !!rules &&
    Number.isInteger(rules.maxScore) &&
    rules.maxScore >= 1 &&
    rules.maxScore <= 2147483647
  )
}
const platforms = ['mobile', 'desktop'] as const
const inputs = [
  'tap',
  'drag',
  'keyboard',
  'mouse',
  'gamepad',
  'motion',
  'haptic',
  'microphone',
  'camera',
] as const
export type ActionSource = 'microphone' | 'camera'
export type RealtimeRules = { template: 'comet-v1' | 'drift-v1'; seats: number; hz: number }
export function isRealtimeRules(value: unknown): value is RealtimeRules {
  const spec = value as RealtimeRules
  return (
    (spec?.template === 'comet-v1' || spec?.template === 'drift-v1') &&
    Object.keys(spec).length === 3 &&
    Number.isInteger(spec.seats) &&
    spec.seats >= 2 &&
    spec.seats <= 32 &&
    Number.isInteger(spec.hz) &&
    spec.hz >= 1 &&
    spec.hz <= 30
  )
}
export type GameLocale = 'en' | 'zh-CN' | 'ja'
export type Translation = { title: string; hint: string; ui?: Record<string, string> }
export type GameManifest = {
  orientation?: 'any' | 'portrait' | 'landscape'
  platforms?: (typeof platforms)[number][]
  inputs?: (typeof inputs)[number][]
  locales?: Partial<Record<GameLocale, Translation>>
  offline?: 'allow' | 'online'
  multiplayer?: { template: 'rally-v1'; seats: 2 | 4 } | RealtimeRules
  version: 1
  id: string
  title: string
  genre: string
  hint: string
  takeover: 'continue' | 'fresh'
  accent: string
  preload?: 'paused'
  challenge?: ChallengeRules
  sdk?: PlatformRules
  renderers?: Renderer[]
}
export const isId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9-]{1,64}$/.test(id)

function namedRules(items: unknown, cap: number, fields: string[]) {
  if (!Array.isArray(items) || items.length > cap) return false
  const ids = new Set<string>()
  for (const item of items) {
    if (
      !isId(item?.id) ||
      ids.has(item.id) ||
      typeof item.title !== 'string' ||
      !item.title.trim() ||
      item.title.length > 32 ||
      Object.keys(item).some((k) => !['id', 'title', ...fields].includes(k))
    )
      return false
    ids.add(item.id)
  }
  return true
}

export function isPlatformRules(input: unknown): input is PlatformRules {
  const sdk = input as PlatformRules | undefined
  if (
    sdk?.version !== 2 ||
    Object.keys(sdk).some(
      (k) => !['version', 'ruleVersion', 'gamepad', 'boards', 'achievements', 'levels'].includes(k),
    ) ||
    (sdk.gamepad !== undefined && typeof sdk.gamepad !== 'boolean') ||
    (sdk.ruleVersion !== undefined && (!Number.isSafeInteger(sdk.ruleVersion) || sdk.ruleVersion < 1)) ||
    !namedRules(sdk.boards, 16, ['order', 'maxScore']) ||
    !namedRules(sdk.achievements, 32, ['board', 'level', 'kind', 'threshold']) ||
    !namedRules(sdk.levels, 32, [])
  )
    return false
  return (
    sdk.boards.every(
      (b) =>
        (b.order === 'asc' || b.order === 'desc') &&
        Number.isInteger(b.maxScore) &&
        b.maxScore > 0 &&
        b.maxScore <= 2147483647,
    ) &&
    sdk.achievements.every((a) => {
      if (!Number.isInteger(a.threshold)) return false
      if ('level' in a)
        return (
          (a.kind === 'attempts' || a.kind === 'clears') &&
          !('board' in a) &&
          a.threshold >= 1 &&
          a.threshold <= 1000000 &&
          sdk.levels.some((l) => l.id === a.level)
        )
      if (a.kind === 'event' || a.kind === 'count' || a.kind === 'collect')
        return !('board' in a) && a.threshold >= 1 && a.threshold <= (a.kind === 'event' ? 1 : 1000000)
      if (!('board' in a) || (a.kind !== undefined && a.kind !== 'best')) return false
      const board = sdk.boards.find((b) => b.id === a.board)
      return board && a.threshold >= 0 && a.threshold <= board.maxScore
    })
  )
}

export function gameLocale(language: string): GameLocale {
  if (/^ja(?:-|$)/i.test(language)) return 'ja'
  return /^en(?:-|$)/i.test(language) ? 'en' : 'zh-CN'
}
export function localizeGame<T extends Pick<GameManifest, 'title' | 'hint' | 'locales'>>(
  game: T,
  language: string,
): T {
  const key = gameLocale(language)
  const copy = game.locales?.[key] ?? (key === 'ja' ? game.locales?.en : undefined)
  return copy ? { ...game, title: copy.title, hint: copy.hint } : game
}
function subset(items: unknown, allowed: readonly string[]) {
  return (
    items === undefined ||
    (Array.isArray(items) &&
      items.length > 0 &&
      items.length <= allowed.length &&
      items.every((i) => allowed.includes(i)) &&
      new Set(items).size === items.length)
  )
}
export function validTranslations(input: unknown) {
  if (input === undefined) return true
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  return Object.entries(input).every(([language, t]: [string, Translation]) => {
    if (
      !['zh-CN', 'en', 'ja'].includes(language) ||
      !t ||
      Object.keys(t).some((k) => !['title', 'hint', 'ui'].includes(k)) ||
      ![t.title, t.hint].every((v) => typeof v === 'string' && v.trim() && v.length <= 80)
    )
      return false
    return (
      t.ui === undefined ||
      !!(
        t.ui &&
        typeof t.ui === 'object' &&
        !Array.isArray(t.ui) &&
        Object.keys(t.ui).length <= 64 &&
        Object.entries(t.ui).every(
          ([k, v]) =>
            /^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$/.test(k) && typeof v === 'string' && v.length <= 128,
        )
      )
    )
  })
}
export type GameContext = {
  language: GameLocale
  text?: Translation
  orientation?: GameManifest['orientation']
  inputs?: GameManifest['inputs']
  gamepad: boolean
  solo: boolean
  offline: boolean
  supported: boolean
}
export function validContext(raw: unknown): raw is GameContext {
  const c = raw as GameContext
  return (
    (c?.language === 'en' || c?.language === 'zh-CN' || c?.language === 'ja') &&
    (c.text === undefined || validTranslations({ [c.language]: c.text })) &&
    subset(c.inputs, inputs) &&
    (c.orientation === undefined || ['any', 'landscape', 'portrait'].includes(c.orientation)) &&
    [c.gamepad, c.solo, c.offline, c.supported].every((b) => typeof b === 'boolean')
  )
}
export function isManifest(value: unknown): value is GameManifest {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const room = v.multiplayer as GameManifest['multiplayer']
  return (
    v.version === 1 &&
    (v.orientation === undefined ||
      v.orientation === 'any' ||
      v.orientation === 'landscape' ||
      v.orientation === 'portrait') &&
    subset(v.platforms, platforms) &&
    subset(v.inputs, inputs) &&
    validTranslations(v.locales) &&
    (v.offline === undefined || v.offline === 'allow' || v.offline === 'online') &&
    (room === undefined ||
      (isRealtimeRules(room) && v.offline !== 'allow') ||
      (room?.template === 'rally-v1' &&
        (room.seats === 2 || room.seats === 4) &&
        Object.keys(room).length === 2 &&
        v.offline !== 'allow')) &&
    isId(v.id) &&
    [v.title, v.genre, v.hint].every((x) => typeof x === 'string' && x.trim() && x.length <= 80) &&
    (v.takeover === 'continue' || v.takeover === 'fresh') &&
    (v.challenge === undefined || validRules(v.challenge)) &&
    (v.sdk === undefined || isPlatformRules(v.sdk)) &&
    (v.renderers === undefined ||
      (Array.isArray(v.renderers) &&
        v.renderers.length > 0 &&
        v.renderers.length <= renderers.length &&
        v.renderers.every(isRenderer) &&
        new Set(v.renderers).size === v.renderers.length)) &&
    (v.preload === undefined || v.preload === 'paused') &&
    typeof v.accent === 'string' &&
    /^#[a-f0-9]{6}$/i.test(v.accent)
  )
}
