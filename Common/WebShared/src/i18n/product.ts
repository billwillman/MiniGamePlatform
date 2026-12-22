import type { ContentInfo, ReviewRound, ReturnCohort } from '@mini/contracts'
import { say } from './locale'
export const labelNames = {
  flashes: say('闪光', 'Flashes'),
  violence: say('暴力', 'Violence'),
  fear: say('惊吓', 'Fear'),
  chat: say('聊天', 'Chat'),
  purchases: say('内购', 'Purchases'),
  language: say('粗俗用语', 'Strong language'),
}
export function ratingName(value?: string) {
  return value === 'all'
    ? say('全年龄', 'All ages')
    : value && value !== 'unrated'
      ? value
      : say('未标注', 'Unrated')
}
export function contentSummary(info: ContentInfo) {
  return [ratingName(info.rating), ...(info.labels || []).map((k) => labelNames[k])].join(' · ')
}
export function roundTitle(r: ReviewRound) {
  const names = {
    open: say('待整改', 'Action required'),
    answered: say('已回复 · 待复测或送审', 'Answered · Retest or submit'),
    appealed: say('申诉待处理', 'Appeal pending'),
    waived: say('申诉通过 · 可重新送审', 'Appeal granted · Resubmit'),
    submitted: say('已重新送审', 'Resubmitted'),
    approved: say('已通过', 'Approved'),
    returned: say('再次退回', 'Returned again'),
  }
  return 'v' + r.number + ' · #' + r.revision + ' · ' + names[r.state]
}
export function returnSummary(row: ReturnCohort) {
  const format = (lost: number, total: number) =>
    total ? lost + '/' + total + ' (' + Math.round((lost / total) * 100) + '%)' : '—'
  return (
    say('未回访', 'No return') +
    ' · 24h ' +
    format(row.dayLost, row.day) +
    ' · 7d ' +
    format(row.weekLost, row.week)
  )
}
export const cohortNote = say(
  '按登录账号首次开局或首次上报该关后，是否再次开局同版统计。只计已满观察期者，— 表示暂无样本。每版最近 4096 条入组记录。',
  'First play or first level report per account. Counts those with no new run on this version within each completed window. — means no eligible players. Latest 4,096 cohort entries per version.',
)
