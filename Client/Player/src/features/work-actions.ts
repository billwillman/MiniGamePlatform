import { requestId as newRequestId } from '@mini/web-shared'
import { say } from '@mini/web-shared'
import { api } from './player-api'
import { button, node, notify } from './community-ui'
import './work-actions.css'

type Work = { id: string; title: string; snapshot: string }
export const workPath = (work: Work) => '/social/works/' + work.id + '/' + work.snapshot
function sheet(title: string) {
  const panel = node('dialog', 'work-sheet')
  const close = button(say('关闭', 'Close'), () => panel.close())
  panel.append(node('h3', '', title), close)
  panel.onclose = () => panel.remove()
  document.body.append(panel)
  panel.showModal()
  return panel
}
export function shareWork(work: Work, community: boolean) {
  const url = location.origin + (community ? '/p/' : '/g/') + work.id
  const panel = sheet(work.title)
  const field = node('input')
  field.value = url
  field.readOnly = true
  field.onfocus = () => field.select()
  field.setAttribute('aria-label', say('分享链接', 'Share URL'))
  panel.append(
    node(
      'p',
      '',
      community
        ? say('社区版 · 扫码试玩', 'Community · Scan to play')
        : say('推荐版 · 扫码开玩', 'Featured · Scan to play'),
    ),
    field,
    button(say('复制链接', 'Copy link'), async () => {
      try {
        await navigator.clipboard.writeText(url)
        notify(say('链接已复制', 'Link copied'))
      } catch {
        field.focus()
        field.select()
      }
    }),
  )
  if (navigator.share)
    panel.append(
      button(say('分享给朋友', 'Share'), async () => {
        try {
          await navigator.share({ title: work.title, url })
        } catch (e) {
          if ((e as Error).name !== 'AbortError') throw e
        }
      }),
    )
  const qr = node('canvas')
  qr.setAttribute('aria-label', say('作品二维码', 'Game QR'))
  void import('qrcode')
    .then(async (lib) => {
      await lib.toCanvas(qr, url, { width: 240, margin: 4 })
      if (panel.open) field.before(qr)
    })
    .catch(() => notify(say('二维码暂不可用，请复制链接', 'Copy the link instead')))
}
export function reportWork(work: Work, actor: string, community: boolean, comment?: string) {
  const panel = sheet(comment ? say('举报评论', 'Report comment') : say('举报作品', 'Report game'))
  const field = node('textarea')
  field.placeholder = say('请简述遇到的问题', 'Describe the issue')
  field.maxLength = 240
  panel.append(
    field,
    button(say('提交举报', 'Submit'), async () => {
      await api(
        workPath(work),
        {
          kind: 'report',
          channel: community ? 'community' : 'recommended',
          comment,
          reason: field.value,
        },
        actor,
      )
      panel.close()
      notify(say('举报已提交', 'Report submitted'))
    }),
  )
}
let returning = false
export function measure(kind: 'first' | 'switch' | 'community') {
  const start = performance.now()
  let sent = false
  try {
    const today = new Date().toISOString().slice(0, 10)
    const first = localStorage.getItem('fp-first-day')
    returning = !!first && first < today
    if (!first) localStorage.setItem('fp-first-day', today)
  } catch {}
  return (state: string) => {
    if (sent || !['error', 'demo'].includes(state)) return
    sent = true
    const payload = {
      kind,
      nonce: newRequestId(),
      returning,
      ready: state === 'demo',
      elapsed: Math.min(120000, Math.round(performance.now() - start)),
      device: matchMedia('(pointer:coarse)').matches ? 'mobile' : 'desktop',
    }
    void api('/social/sample', payload, undefined, true).catch(() => {})
  }
}
type Update = { id: string; title: string; game: string; created: string; read: boolean }
const alertKey = (actor: string) => 'fp-alerts-' + actor
export async function updates(actor: string, box?: HTMLElement) {
  const { items } = await api<{ items: Update[] }>('/wishes/updates', undefined, actor)
  const unseen = items.filter((row) => !row.read)
  if (box) {
    if (!box.isConnected) return false
    const enabled = () => localStorage.getItem(alertKey(actor)) === 'yes'
    if ('Notification' in window && isSecureContext) {
      const name = () =>
        enabled() ? say('关闭本机提醒', 'Disable alerts') : say('开启本机提醒', 'Enable alerts')
      const control = button(
        name(),
        async () => {
          if (enabled()) localStorage.removeItem(alertKey(actor))
          else if ((await Notification.requestPermission()) === 'granted')
            localStorage.setItem(alertKey(actor), 'yes')
          else notify(say('未取得设备通知权限', 'Permission not granted'))
          control.textContent = name()
        },
        'social-secondary',
      )
      box.append(
        control,
        node('small', '', say('仅在打开本站时提醒许愿更新', 'Wish alerts while visiting this site')),
      )
    }
    for (const row of items) {
      box.append(
        button(
          (row.read ? '' : '● ') + row.title,
          async () => {
            if (!row.read) await api('/wishes/updates', { id: row.id }, actor)
            location.assign('/p/' + encodeURIComponent(row.game))
          },
          'social-link',
        ),
      )
    }
  } else if (unseen.length && 'Notification' in window && Notification.permission === 'granted') {
    const key = alertKey(actor),
      newest = unseen[0]
    try {
      if (localStorage.getItem(key) === 'yes' && localStorage.getItem(key + '-last') !== newest.id) {
        const options = { tag: key, body: newest.title }
        const worker = await navigator.serviceWorker?.getRegistration()
        if (worker) await worker.showNotification('FlipPlay', options)
        else new Notification('FlipPlay', options)
        localStorage.setItem(key + '-last', newest.id)
      }
    } catch {
      /* The inbox remains the primary delivery channel. */
    }
  }
  return !!unseen.length
}
