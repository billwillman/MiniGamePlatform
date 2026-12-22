import { say } from '../i18n/locale'

export type Trial = {
  generation: number
  state: 'queued' | 'running' | 'pass' | 'failed'
  snapshot: string
  trailer: string
  approved: boolean | null
  feedback: string | null
  published: boolean | null
  image?: string
  history: {
    generation: number
    created: string
    report: {
      bytes: number
      device: string
      viewport: { width: number; height: number }
      readyMs?: number
      interactiveMs?: number
      resumed?: boolean
      errors: string[]
      files: { path: string; bytes: number; first: boolean }[]
      warning?: boolean
      quality?: 'ok' | 'warning' | 'over' | 'unknown'
      constrained?: {
        profile?: { downloadKbps: number; uploadKbps: number; latencyMs: number; cpuSlowdown: number }
        readyMs?: number
        interactiveMs?: number
        resumed?: boolean
        errors: string[]
      }
    }
  }[]
}
export function trialReport(trial: Trial) {
  const section = document.createElement('section')
  section.className = 'trial-report'
  section.style.cssText =
    'min-width:0;overflow-wrap:anywhere;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;line-height:1.6'
  function text(content: string, tag = 'p') {
    const el = document.createElement(tag)
    el.textContent = content
    section.append(el)
    return el
  }
  const names = {
    queued: say('等待中', 'Queued'),
    running: say('试跑中', 'Running'),
    pass: say('已通过', 'Passed'),
    failed: say('需整改', 'Failed'),
  }
  text(say('自动试跑', 'Trial') + ' ' + trial.generation + ' · ' + names[trial.state], 'h3')
  if (trial.trailer)
    text(
      say('预告片', 'Trailer') +
        ' · ' +
        (trial.approved === null
          ? say('待审核', 'Pending')
          : trial.approved
            ? names.pass
            : names.failed) +
        ' ' +
        (trial.feedback || ''),
    )
  if (trial.image) {
    const shot = document.createElement('img')
    shot.alt = say('触屏试跑截图', 'Touch trial screenshot')
    shot.src = 'data:image/jpeg;base64,' + trial.image
    shot.style.cssText = 'max-width:100%;max-height:230px;border-radius:12px;justify-self:center'
    section.append(shot)
  }
  for (const item of trial.history) {
    const r = item.report
    const recent = item.generation === trial.generation
    const title = new Date(item.created).toLocaleString() + ' · ' + (r.errors.join(' · ') || names.pass)
    if (!recent) {
      text('#' + item.generation + ' · ' + title, 'small')
      continue
    }
    text(title)
    if (!r.viewport) continue
    text(r.device + ' · ' + r.viewport.width + ' × ' + r.viewport.height, 'small')
    text(
      say('首屏 ', 'First screen ') +
        (r.bytes / 1048576).toFixed(2) +
        ' MiB · ' +
        say('就绪 ', 'Ready ') +
        (r.readyMs ?? '—') +
        ' ms · ' +
        say('触控接管 ', 'Interactive ') +
        (r.interactiveMs ?? '—') +
        ' ms · ' +
        say('恢复 ', 'Resume ') +
        (r.resumed ? '✓' : '—'),
    )
    if (r.quality === 'over')
      text(
        say(
          '首屏超过 4 MiB，推荐前需精简资源并复测。社区发布仍按常规试跑结果判断。',
          'Above 4 MiB. Reduce initial transfers and retest before requesting a feature. Community release uses the standard trial.',
        ),
      )
    else if (r.quality === 'warning' && r.bytes >= 3 * 1048576)
      text(
        say(
          '首屏已达 3 MiB，仍符合 4 MiB 推荐上限。建议延后加载非必要资源，将首屏控制在 3 MiB 以下。',
          'Within the 4 MiB featured limit. Defer nonessential files to stay below 3 MiB.',
        ),
      )
    else if (!r.quality && r.warning)
      text(say('首屏超过 4 MiB，建议拆分首屏以外的资源。', 'Above 4 MiB. Defer nonessential files.'))
    if (r.constrained) {
      const s = r.constrained,
        p = s.profile
      text(
        say('弱网与 CPU 限速模拟', 'Throttled network and CPU') +
          (p
            ? ' · ↓ ' +
              p.downloadKbps / 1000 +
              ' Mbps · ↑ ' +
              p.uploadKbps / 1000 +
              ' Mbps · ' +
              p.latencyMs +
              ' ms · CPU ×' +
              p.cpuSlowdown
            : ''),
        'small',
      )
      text(
        s.errors.length
          ? s.errors.join(' · ')
          : say('就绪 ', 'Ready ') +
              s.readyMs +
              ' ms · ' +
              say('触控接管 ', 'Interactive ') +
              s.interactiveMs +
              ' ms · ' +
              say('恢复 ', 'Resume ') +
              (s.resumed ? '✓' : '—'),
      )
    }
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = say('请求明细', 'Transfers') + ' · ' + r.files.length
    details.append(summary)
    for (const file of r.files) {
      const part = document.createElement('p')
      part.textContent =
        (file.first ? say('首屏', 'Initial') : say('后续', 'Later')) +
        ' · ' +
        file.path +
        ' · ' +
        file.bytes +
        ' B'
      details.append(part)
    }
    section.append(details)
  }
  const download = document.createElement('button')
  download.textContent = say('下载接入报告', 'Download report') + ' · JSON'
  download.onclick = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(trial, null, 2)], { type: 'application/json' }),
    )
    link.download = 'trial-' + trial.snapshot.slice(0, 12) + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
  section.append(download)
  return section
}
