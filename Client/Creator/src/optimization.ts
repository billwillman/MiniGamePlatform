import type { CreatorProject, CreatorVersion, EngineOptimization } from '@mini/contracts'
import { button, downloadZip, node, request, run } from './ui'
import './optimization.css'

const labels = {
  queued: '等待原版试跑与优化',
  working: '正在拆分引擎并压缩资源',
  testing: '正在验证启动、触控与恢复',
  failed: '优化未通过',
  done: '优化草稿已就绪',
}
const size = (n: number) => (n / 1048576).toFixed(2) + ' MiB'
export function enginePanel(p: CreatorProject, v: CreatorVersion, reload: () => Promise<void>) {
  const job = v.optimization!
  const result = v.snapshot === job.result
  const path = 'creator/games/' + p.id + '/' + job.source
  const panel = node('section', '', 'engine-result')
  const badge = node('b', job.engine === 'unity' ? 'Unity' : 'Godot')
  const info = node('div', '', 'engine-info')
  const status = node('span')
  status.setAttribute('role', 'status')
  info.append(badge, status)
  panel.append(info)
  function display(j: EngineOptimization) {
    panel.dataset.state = j.state
    status.textContent = result
      ? '优化版 · ' + j.parts + ' 个分片'
      : j.state === 'done'
        ? '原版 · 已生成 v' + j.number
        : '原版 · ' + labels[j.state]
    if (result && j.baseline && j.optimized) {
      const metric = node('div', '', 'engine-info')
      metric.append(
        node('span', `首屏 ${size(j.baseline)} → ${size(j.optimized)}`),
        node('strong', `节省 ${Math.round((1 - j.optimized / j.baseline) * 100)}%`),
      )
      panel.append(metric)
    }
    if (j.state === 'failed') panel.append(node('small', (j.reason || '请稍后重试') + '。原包已保留。'))
  }
  display(job)
  if (!result) {
    const actions = node('div', '', 'bar')
    actions.append(
      button('下载原包', () => run(() => downloadZip(path + '/original', p.id + '-original.zip'))),
    )
    const retry = () =>
      actions.append(
        button('重新优化', () =>
          run(async () => {
            await request(path + '/optimize', {})
            await reload()
          }),
        ),
      )
    if (job.state === 'failed' && v === p.versions[0] && !p.channels.blocked) retry()
    panel.append(actions)
    // Poll only the latest visible work. Never dismiss an editor or replace a newly selected project.
    if (v === p.versions[0] && !['done', 'failed'].includes(job.state)) {
      let delay = 1800
      async function poll() {
        if (!panel.isConnected) return
        if (!document.hidden && !document.querySelector('dialog[open], [aria-busy=true]')) {
          try {
            const fresh = await request<CreatorProject>('creator/games/' + p.id)
            if (!panel.isConnected) return
            const next = fresh.versions.find((item) => item.snapshot === v.snapshot)?.optimization
            if (
              !next ||
              fresh.revision !== p.revision ||
              next.state === 'failed' ||
              next.state === 'done'
            ) {
              if (next) display(next)
              if (next?.state === 'failed' && !fresh.channels.blocked && fresh.revision === p.revision) {
                retry()
                return
              }
              actions.append(
                button(next?.result ? '查看优化草稿' : '刷新版本', () => run(reload), 'primary'),
              )
              return
            }
            display(next)
            delay = Math.min(5000, delay + 700)
          } catch {
            delay = Math.min(30000, delay * 2)
          }
        }
        window.setTimeout(poll, delay)
      }
      window.setTimeout(poll, delay)
    }
  }
  return panel
}
