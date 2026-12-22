export const careerLimit = 12
export type CareerTotals = { rounds: number; games: number; halves: number; perfects: number }
export const milestones = [
  { id: 'first', title: '初登赛场', metric: 'rounds', target: 1, goal: '完成首局挑战' },
  { id: 'half', title: '渐入佳境', metric: 'halves', target: 1, goal: '单局达到满分的 50%' },
  { id: 'variety', title: '多面手', metric: 'games', target: 3, goal: '挑战 3 款游戏' },
  { id: 'ten', title: '十战磨砺', metric: 'rounds', target: 10, goal: '完成 10 局挑战' },
  { id: 'perfect', title: '完美一局', metric: 'perfects', target: 1, goal: '任一游戏取得满分' },
  { id: 'hundred', title: '百战老将', metric: 'rounds', target: 100, goal: '完成 100 局挑战' },
] as const
export type Milestone = (typeof milestones)[number]['id']
export type Settlement = { ok: true; unlocked?: Milestone[] }
export type GameRecord = {
  title: string
  version: number
  rounds: number
  latest: number
  best: number
  maxScore: number
  current: boolean
}
export type Career = { version: 1; totals: CareerTotals; records: GameRecord[] }

export function newMilestones(after: CareerTotals, increment: CareerTotals): Milestone[] {
  return milestones
    .filter(
      ({ metric, target }) => after[metric] >= target && after[metric] - increment[metric] < target,
    )
    .map((m) => m.id)
}
export function isCareer(value: unknown): value is Career {
  const c = value as Career | undefined
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0
  const t = c?.totals
  return (
    c?.version === 1 &&
    !!t &&
    [t.rounds, t.games, t.halves, t.perfects].every(count) &&
    t.games <= t.rounds &&
    t.halves <= t.rounds &&
    t.perfects <= t.halves &&
    Array.isArray(c.records) &&
    c.records.length === Math.min(t.games, careerLimit) &&
    c.records.every(
      (r) =>
        typeof r?.title === 'string' &&
        r.title.length > 0 &&
        r.title.length <= 80 &&
        typeof r.current === 'boolean' &&
        [r.version, r.rounds, r.latest, r.best, r.maxScore].every(count) &&
        r.version > 0 &&
        r.rounds > 0 &&
        r.maxScore > 0 &&
        r.latest <= r.best &&
        r.best <= r.maxScore,
    )
  )
}
