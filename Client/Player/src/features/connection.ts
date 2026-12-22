import { msg } from '@mini/web-shared'
import './connection.css'

// A connectivity event is a hint. Confirm that the origin can reach the shared database.
// Never replay a mutation or replace a live iframe on reconnect.
let started = false
export function watchConnection(change: (available: boolean) => void) {
  if (started) return
  started = true
  const banner = document.createElement('div')
  banner.className = 'network-notice'
  banner.setAttribute('role', 'status')
  banner.hidden = true
  document.querySelector('.stage-top')!.append(banner)
  let ticket = 0,
    timer: number | undefined,
    pending = false,
    failed = false
  function show(text: string) {
    clearTimeout(timer)
    banner.removeAttribute('data-state')
    banner.textContent = text
    banner.hidden = false
  }
  function offline() {
    ticket++
    pending = false
    failed = true
    change(false)
    show(msg('网络已断开 · 云存档暂不可用'))
  }
  async function reconnect() {
    if (!failed || document.hidden || !navigator.onLine || pending) return
    const attempt = ++ticket
    pending = true
    show(msg('正在恢复连接…'))
    const result = await fetch('/readyz', {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(4000),
    })
      .then((r) => r.ok && r.json())
      .catch(() => null)
    if (attempt !== ticket) return
    pending = false
    if (result?.ready !== true) {
      show(msg('服务暂不可用'))
      const retry = document.createElement('button')
      retry.textContent = msg('重新连接')
      retry.type = 'button'
      retry.onclick = reconnect
      banner.append(retry)
      return
    }
    failed = false
    change(true)
    show(msg('连接已恢复'))
    banner.dataset.state = 'ready'
    timer = window.setTimeout(() => {
      banner.hidden = true
    }, 2200)
  }
  window.addEventListener('offline', offline)
  window.addEventListener('online', reconnect)
  document.addEventListener('visibilitychange', reconnect)
  if (!navigator.onLine) offline()
}
