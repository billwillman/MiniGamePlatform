import type { CreatorProject, CreatorVersion, ReturnCohort } from '@mini/contracts'
import { returnSummary, cohortNote } from '@mini/web-shared'
import { say, trialReport, type Trial } from '@mini/web-shared'
import { actions, button, field, node, notify, open, panel, request, run } from './ui'
import './studio.css'

type Stats = {
  cohorts?: ReturnCohort[]
  starts: number
  finishes: number
  community: number
  levels: { level: string; attempts: number; retries: number; completed: number; unresolved: number }[]
}
const base = (p: CreatorProject, v: CreatorVersion) => 'creator/games/' + p.id + '/' + v.snapshot
export function checks(p: CreatorProject, v: CreatorVersion) {
  const path = base(p, v)
  let timer: number | undefined,
    live = true
  open(say('接入报告', 'Version report') + ' · v' + v.number, () => {
    live = false
    clearTimeout(timer)
  })
  async function load() {
    const trial = await request<Trial>(path + '/checks')
    if (!live) return
    panel.replaceChildren(trialReport(trial))
    actions.replaceChildren()
    if (trial.state === 'queued' || trial.state === 'running') {
      timer = window.setTimeout(
        () =>
          void load().catch((e) => {
            if (live) notify(e.message)
          }),
        1800,
      )
    } else
      actions.append(
        button(
          say('重新试跑', 'Retest'),
          () =>
            run(async () => {
              await request(path + '/retest', { generation: trial.generation })
              await load()
            }),
          'primary',
        ),
      )
  }
  void run(load)
}

export function insights(p: CreatorProject, v: CreatorVersion, current: boolean) {
  const path = base(p, v)
  let live = true
  open(say('作品表现', 'Performance') + ' · v' + v.number, () => {
    live = false
  })
  const grid = node('div', '', 'insight-grid')
  const select = node('select')
  select.append(new Option(say('选择对比版本', 'Compare to'), ''))
  for (const version of p.versions)
    if (version.snapshot !== v.snapshot)
      select.append(new Option('v' + version.number, version.snapshot))
  const chart = async (version: CreatorVersion) => {
    const data = await request<Stats>(base(p, version) + '/insights')
    const card = node('article', '', 'stat-card')
    card.append(
      node('h3', 'v' + version.number),
      node('b', String(data.starts)),
      node('small', say('推荐开局', 'Recommended starts')),
      node(
        'p',
        say('完成 ', 'Finished ') +
          data.finishes +
          ' · ' +
          say('社区开局 ', 'Community starts ') +
          data.community,
      ),
    )
    const overall = data.cohorts?.find((row) => !row.level)
    if (overall) card.append(node('p', returnSummary(overall)))
    if (!data.levels.length) card.append(node('small', say('暂无关卡上报', 'No level reports yet')))
    for (const level of data.levels) {
      card.append(
        node('h4', level.level),
        node(
          'p',
          say('尝试 ', 'Attempts ') + level.attempts + ' · ' + say('重试 ', 'Retries ') + level.retries,
        ),
        node(
          'p',
          say('通过局数 ', 'Runs cleared ') +
            level.completed +
            ' · ' +
            say('尚未通过 ', 'Uncleared ') +
            level.unresolved,
        ),
      )
      const cohort = data.cohorts?.find((row) => row.level === level.level)
      if (cohort) card.append(node('p', returnSummary(cohort)))
    }
    return card
  }
  if (p.versions.length > 1) panel.append(field(say('版本对比', 'Compare'), select))
  panel.append(
    grid,
    node(
      'small',
      say(
        '按同一局的同一关统计重试。尚未通过包含仍在游玩的局。',
        'Retries count extra attempts per level and run. Uncleared includes active runs.',
      ),
    ),
  )
  void run(async () => {
    const first = await chart(v)
    if (live) grid.append(first)
  })
  if (import.meta.env.VITE_P39 === '1') panel.append(node('small', cohortNote))
  select.onchange = () =>
    run(async () => {
      const other = p.versions.find((x) => x.snapshot === select.value)
      grid.children[1]?.remove()
      if (other) {
        const card = await chart(other)
        if (live) grid.append(card)
      }
    })
  if (current) {
    const wish = node('input')
    wish.inputMode = 'numeric'
    wish.placeholder = say('填写愿望卡片中的编号', 'Enter a wish number')
    panel.append(field(say('关联已公开愿望', 'Link an open wish'), wish))
    actions.append(
      button(
        say('关联并通知许愿者', 'Link and notify'),
        () =>
          run(async () => {
            await request(path + '/link', { wish: wish.value.trim() })
            notify(
              say('已关联。重复提交只通知一次。', 'Linked. Duplicate notifications are suppressed.'),
            )
          }),
        'primary',
      ),
    )
  }
}
