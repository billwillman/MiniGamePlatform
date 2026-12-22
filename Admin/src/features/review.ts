import { msg, trialReport, type Trial, contentSummary, say, roundTitle } from '@mini/web-shared'
import type { ReviewRound } from '@mini/contracts'
import type { ChannelRelease, ChannelAction, Project, Version } from '@mini/contracts'
import { api, preview } from './api'
import { actions, body, button, close, el, feedback, notify, open, submit } from './ui'
import './review.css'

const label: Record<ChannelAction | 'metadata', string> = {
  metadata: msg('修改资料'),
  community: msg('发布社区版'),
  withdraw: msg('撤回社区版'),
  cancel: msg('撤销申请'),
  submit: msg('提交推荐'),
  approve: msg('批准推荐'),
  reject: msg('拒绝推荐'),
  unlist: msg('撤下推荐'),
  rollback: msg('回滚推荐'),
  block: msg('全站下架'),
  restore: msg('解除下架'),
}
type Event = {
  action: keyof typeof label
  snapshot: string
  actor: string
  created: string
  reason: string
}
export function channelSummary(project: Project) {
  const channels = project.channels!
  const number = (snapshot: string | null) =>
    snapshot ? 'v' + project.versions.find((v) => v.snapshot === snapshot)?.number : msg('无')
  return channels.blocked
    ? msg('全站下架中')
    : msg('社区 ') +
        number(channels.community) +
        msg(' · 推荐 ') +
        number(project.live) +
        msg(' · 待审 ') +
        number(channels.pending)
}
export async function review(
  project: Project,
  version: Version,
  refresh: (id: string) => Promise<void>,
) {
  let ended = false
  const urls: string[] = []
  open(msg('推荐审核 · v') + version.number, () => {
    ended = true
    urls.forEach((url) => URL.revokeObjectURL(url))
    body.querySelector('video')?.pause()
  })
  const state = project.channels!
  const id = project.id,
    snapshot = version.snapshot
  const title = el('h3', '', version.manifest.title)
  body.append(title, el('p', 'muted', channelSummary(project)))
  try {
    const [{ metadata, events }, { url }] = await Promise.all([
      api<ChannelRelease & { events: Event[] }>('/review/' + id + '/' + snapshot),
      preview(id, snapshot),
    ])
    if (ended) return
    if (import.meta.env.VITE_P50 === '1') {
      await (
        await import('./creator-lab')
      ).media(
        id,
        snapshot,
        () => ended,
        urls,
        () => review(project, version, refresh),
      )
      if (ended) return
    }
    const media = el('div', 'review-media')
    const cover = el('img')
    cover.src = url + metadata.cover
    cover.alt = msg('作品封面')
    media.append(cover)
    if (metadata.trailer) {
      const trailer = el('video')
      trailer.controls = true
      trailer.playsInline = true
      trailer.preload = 'none'
      trailer.src = url + metadata.trailer
      media.append(trailer)
    }
    const log = el('details', 'review-log')
    log.append(el('summary', '', msg('最近操作 · ') + events.length))
    for (const event of events) {
      const v = project.versions.find((v) => v.snapshot === event.snapshot)
      log.append(
        el(
          'p',
          'muted',
          new Date(event.created).toLocaleString() +
            ' · ' +
            (event.actor === 'operator' ||
            ['approve', 'reject', 'unlist', 'block', 'restore', 'rollback'].includes(event.action)
              ? msg('运营')
              : msg('作者')) +
            ' · ' +
            label[event.action] +
            ' v' +
            v?.number +
            ' ' +
            event.reason,
        ),
      )
    }
    body.append(
      media,
      el('p', '', metadata.description || msg('暂无简介')),
      el('p', 'muted', metadata.notes || msg('暂无更新说明')),
      log,
    )
    if (import.meta.env.VITE_NEXT === '1') {
      const path = '/review/' + id + '/' + snapshot
      const check = await api<Trial>(path + '/checks')
      if (ended) return
      const details = el('details', 'review-log')
      details.append(
        el(
          'summary',
          '',
          '接入报告 · ' +
            { failed: '需整改', pass: '通过', queued: '排队中', running: '试跑中' }[check.state],
        ),
        trialReport(check),
      )
      if (check.state === 'pass' || check.state === 'failed')
        details.append(
          button('重新试跑', () =>
            submit(async () => {
              await api(path + '/retest', { generation: check.generation })
              await review(project, version, refresh)
            }),
          ),
        )
      details.append(button('刷新报告', () => void review(project, version, refresh)))
      body.append(details)
      if (import.meta.env.VITE_P39 === '1') {
        body.append(
          el('p', 'muted', say('作者标注', 'Creator labels') + ' · ' + contentSummary(metadata)),
        )
        for (const [lang, t] of Object.entries(metadata.translations ?? {})) {
          body.append(el('p', '', lang + ' · ' + t.description + ' · ' + t.notes))
        }
        const { rounds } = await api<{ rounds: ReviewRound[] }>(path + '/rounds')
        if (ended) return
        for (const row of rounds) {
          const box = el('details', 'review-log')
          box.open = row === rounds[0]
          box.append(el('summary', '', roundTitle(row)))
          for (const [i, issue] of row.issues.entries()) {
            box.append(el('p', '', i + 1 + '. ' + issue), el('p', 'muted', row.replies[i] || '—'))
          }
          if (row.appeal)
            box.append(
              el('b', '', say('申诉', 'Appeal')),
              el('p', '', row.appeal),
              el('p', 'muted', row.finding),
            )
          if (row.state === 'appealed' && box.open) {
            const input = el('textarea', 'review-reason')
            input.placeholder = say('填写复核意见', 'Explain your decision')
            input.maxLength = 320
            const decide = (allow: boolean) =>
              submit(async () => {
                await api('/review/' + id + '/' + row.snapshot + '/rounds', {
                  allow,
                  text: input.value,
                  stamp: row.stamp,
                  revision: row.revision,
                })
                close()
                await refresh(id)
                notify(say('申诉已处理', 'Appeal reviewed'))
              })
            box.append(
              input,
              button(say('申诉通过', 'Grant appeal'), () => decide(true)),
              button(say('维持整改', 'Keep tasks'), () => decide(false)),
            )
          }
          body.append(box)
        }
      }
      if (check.trailer && !check.published && !check.approved) {
        const feedback = el('textarea', 'review-reason')
        feedback.placeholder = '预告片审核意见，退回时必填'
        feedback.maxLength = 240
        const decide = (approved: boolean) =>
          submit(async () => {
            await api(path + '/media', { approved, trailer: check.trailer, feedback: feedback.value })
            await review(project, version, refresh)
          })
        body.append(
          feedback,
          button('预告片通过', () => decide(true)),
          button('退回预告片', () => decide(false)),
        )
      }
    }
    const reason = el('textarea', 'review-reason')
    reason.maxLength = 300
    reason.placeholder = msg('拒绝推荐、全站下架时请填写原因')
    reason.setAttribute('aria-label', msg('审核原因'))
    const select = el('select', 'review-reason')
    select.setAttribute('aria-label', msg('审核操作'))
    select.append(new Option(msg('选择审核操作'), ''))
    const option = (action: ChannelAction) => select.append(new Option(label[action], action))
    if (state.blocked) option('restore')
    else {
      if (state.pending === snapshot) {
        option('approve')
        option('reject')
      }
      if (project.live === snapshot) option('unlist')
      else if (project.live && version.approved) option('rollback')
      option('block')
    }
    const hint = el('p', 'muted')
    const accept = button(
      msg('确认操作'),
      () =>
        submit(async () => {
          const action = select.value as ChannelAction
          if (!action) return
          if (['reject', 'block'].includes(action) && !reason.value.trim())
            throw Error(msg('请填写审核原因'))
          await api('/review/' + id + '/decision', {
            action,
            revision: project.revision,
            snapshot,
            reason: reason.value.trim(),
            issues:
              import.meta.env.VITE_P39 === '1' && action === 'reject'
                ? reason.value
                    .split(/\r?\n/)
                    .map((x) => x.trim())
                    .filter(Boolean)
                : undefined,
          })
          close()
          await refresh(id)
          notify(label[action] + msg('成功'))
        }),
      'primary',
    )
    accept.disabled = true
    select.onchange = () => {
      accept.disabled = !select.value
      if (import.meta.env.VITE_P39 === '1')
        reason.placeholder =
          select.value === 'reject'
            ? say(
                '逐行填写 1–6 项整改意见，每项最多 240 字，合计 300 字',
                'One issue per line, up to 6 issues, 240 characters each, 300 total',
              )
            : msg('审核原因')
      hint.textContent =
        import.meta.env.VITE_NEXT === '1' && select.value === 'rollback'
          ? '推荐将从 v' +
            project.versions.find((x) => x.snapshot === project.live)?.number +
            ' 回退到 v' +
            version.number +
            '。社区链接保持当前版本，各版存档和成绩独立。'
          : select.value === 'block'
            ? msg('该作品所有版本将从社区和推荐同时下架，待审申请一并撤回。')
            : select.value === 'restore'
              ? msg('解除后仍需重新发布。')
              : select.value === 'approve'
                ? msg('请确认已预览游戏，并核对过封面、预告片和玩法。')
                : msg('此操作不改变当前社区版本。')
    }
    body.append(select, hint, reason)
    actions.append(button(msg('取消'), close), accept)
  } catch (error) {
    if (!ended) feedback.textContent = (error as Error).message
  }
}
