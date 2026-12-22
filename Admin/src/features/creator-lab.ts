import { api } from './api'
import { body, button, el, notify, submit } from './ui'
import './creator-lab.css'
type Insights = {
  search: { lang: string; total: number; empty: number; opened: number }[]
  experiment: { variant: string; players: number; started: number }[]
  edits: { revision: string; game: string; rating: number | null; reason: string; actor: string }[]
}
type Clip = { clip: string; slot: string; status: string; note: string; mime: string; bytes: number }
export async function media(
  id: string,
  snapshot: string,
  stale: () => boolean,
  cleanup: string[],
  refresh: () => Promise<void>,
) {
  const clips = await api<Clip[]>('/review/videos/' + id + '/' + snapshot)
  if (stale()) return
  for (const item of clips) {
    const box = el('section', 'ops-lab')
    const title = el(
      'strong',
      '',
      (item.slot === 'wide' ? '横版' : '竖版') + '独立预告 · ' + Math.ceil(item.bytes / 1024) + ' KB',
    )
    box.append(title)
    const load = button(
      '加载视频',
      async () => {
        load.disabled = true
        try {
          const data = await fetch('/api/v1/admin/review/video/' + item.clip, {
            headers: { authorization: 'Bearer ' + (sessionStorage.getItem('flipplay.operator') ?? '') },
            signal: AbortSignal.timeout(15000),
          })
          if (!data.ok) throw Error('加载失败，请刷新')
          const blob = await data.blob()
          if (stale()) return
          const video = el('video')
          video.controls = true
          video.playsInline = true
          video.src = URL.createObjectURL(blob)
          cleanup.push(video.src)
          video.onerror = () => {
            approve.disabled = true
            title.textContent = '无法播放，请核对视频格式'
          }
          video.onloadedmetadata = () => {
            title.textContent += ' · ' + video.videoWidth + ' × ' + video.videoHeight
            if (video.videoHeight > video.videoWidth !== (item.slot === 'tall')) {
              title.textContent += ' · 方向不符'
              return
            }
            approve.disabled = false
          }
          load.replaceWith(video)
        } catch (e) {
          notify((e as Error).message)
          load.disabled = false
        }
      },
      'manage',
    )
    const approve = button('通过独立预告', () => decide(true), 'manage')
    approve.disabled = true
    const note = el('textarea', 'review-reason')
    const decide = (accept: boolean) =>
      submit(async () => {
        await api('/review/video/' + item.clip, { accept, note: note.value })
        await refresh()
      })
    box.append(load)
    if (item.status === 'pending') {
      note.placeholder = '退回需填写原因'
      note.maxLength = 240
      box.append(
        note,
        approve,
        button('退回独立预告', () => decide(false), 'manage'),
      )
    } else box.append(el('span', '', item.status === 'accepted' ? '已通过' : '已退回 · ' + item.note))
    body.append(box)
  }
}
export async function insights(result: HTMLElement) {
  const [data, actor] = await Promise.all([
    api<Insights>('/review/insights'),
    api<{ role: string }>('/staff'),
  ])
  const summary = el('section', 'ops-lab')
  summary.append(
    el('strong', '', '近七天 · 推荐版搜索与首款试验'),
    el('small', 'muted', '登录账号。首款按首次分配后 30 分钟内是否打开同款，未满窗口暂不计。'),
  )
  for (const row of data.search)
    summary.append(
      el(
        'p',
        '',
        row.lang +
          ' · 搜索 ' +
          row.total +
          ' 次 · 无结果 ' +
          row.empty +
          ' 次 · 点击 ' +
          row.opened +
          ' 次',
      ),
    )
  for (const row of data.experiment)
    summary.append(
      el('p', '', row.variant + ' 组 · ' + row.players + ' 人 · ' + row.started + ' 人开玩'),
    )
  if (!data.search.length && !data.experiment.length)
    summary.append(el('p', 'muted', '暂无已完成的样本'))
  result.append(summary)
  return (card: HTMLElement, id: string) => {
    const box = el('details', 'ops-lab')
    const label = el('summary', '', '运营评分')
    const previous = data.edits.find((x) => x.game === id)
    let revision = previous?.revision ?? '0'
    const current = el(
      'small',
      '',
      previous
        ? '当前 ' + (previous.rating ?? '自动') + ' · ' + previous.actor + ' · ' + previous.reason
        : '当前使用自动评分',
    )
    box.append(label, current)
    if (actor.role === 'operator') {
      const rating = el('input')
      rating.type = 'number'
      rating.min = '0'
      rating.max = '100'
      rating.placeholder = '0–100 分'
      const reason = el('input')
      reason.placeholder = '操作原因（必填）'
      reason.maxLength = 200
      async function save(reset: boolean) {
        if (!reason.value.trim() || (!reset && (!rating.value || !rating.checkValidity())))
          return notify('请核对评分和原因')
        const note = reason.value.trim(),
          value = reset ? null : rating.valueAsNumber
        try {
          const next = await api<{ revision: string }>('/review/insights/' + id, {
            rating: value,
            reason: note,
            previous: revision,
          })
          revision = next.revision
          current.textContent = '当前 ' + (value ?? '自动') + ' · ' + note
          reason.value = ''
        } catch (e) {
          notify((e as Error).message)
        }
      }
      box.append(
        rating,
        reason,
        button('保存评分', () => save(false), 'manage'),
        button('恢复自动评分', () => save(true), 'manage'),
      )
    }
    card.append(box)
  }
}
