import type { RealtimeRules } from '@mini/contracts'

// Reviewed platform code only. An uploaded script never enters the supervisor or a worker.
export const templates = {
  'comet-v1': (lane: number, target: number) => Number(lane === target),
  'drift-v1': (lane: number, target: number) => Number(lane !== target),
} satisfies Record<RealtimeRules['template'], (lane: number, target: number) => number>

export function laneShard(spec: Pick<RealtimeRules, 'template'>) {
  return spec.template === 'drift-v1' ? 1 : 0
}
