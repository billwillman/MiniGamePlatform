import { msg } from '@mini/web-shared'
export const get = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!
export function node<T extends keyof HTMLElementTagNameMap>(tag: T, text = '', cls = '') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}
export function button(text: string, fn: () => void, cls = '') {
  const b = node('button', text, cls)
  b.type = 'button'
  b.onclick = fn
  return b
}
export function field(text: string, input: HTMLElement) {
  const label = node('label', text)
  label.append(input)
  return label
}
const dialog = get<HTMLDialogElement>('dialog')
export const workspace = get('#workspace'),
  panel = get('#panel'),
  actions = get('#actions')
let dispose: (() => void) | undefined,
  busy = false,
  actor = ''
export function identity(id: string) {
  actor = id
}
function message(text: string, err = false) {
  const target = dialog.open ? get('#feedback') : get('#notice')
  target.hidden = !text
  target.className = err ? 'error' : ''
  target.textContent = text
}
export const notify = (text: string) => message(text)
export function close() {
  dispose?.()
  dispose = undefined
  dialog.close()
  panel.replaceChildren()
  actions.replaceChildren()
}
get('#close').onclick = close
dialog.oncancel = (e) => {
  e.preventDefault()
  if (!busy) close()
}
export function open(title: string, cleanup?: () => void) {
  close()
  dispose = cleanup
  get('#heading').textContent = title
  dialog.showModal()
  dialog.scrollTop = 0
  message('')
}
export async function run(fn: () => Promise<void>) {
  if (busy) return
  busy = true
  const target = dialog.open ? dialog : document.body
  target.inert = true
  target.setAttribute('aria-busy', 'true')
  message('')
  try {
    await fn()
  } catch (error) {
    message((error as Error).message, true)
    if (!dialog.open) get('#notice').scrollIntoView({ block: 'nearest' })
  } finally {
    busy = false
    target.inert = false
    target.removeAttribute('aria-busy')
  }
}
export async function request<T>(path: string, data?: object): Promise<T> {
  const file = data instanceof File
  const headers = new Headers()
  if (actor) headers.set('x-player', actor)
  if (data)
    headers.set(
      'content-type',
      file ? (path.includes('/video?') ? data.type : 'application/zip') : 'application/json',
    )
  const send = () =>
    fetch('/api/v1/' + path, {
      headers,
      method: data ? 'POST' : 'GET',
      body: file ? data : data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(file ? 90000 : 15000),
      cache: 'no-store',
      credentials: 'same-origin',
    }).catch(() => {
      throw Error(msg('请求未完成，请检查网络并刷新作品状态'))
    })
  let response = await send()
  if (file && path === 'creator/uploads' && (response.status === 503 || response.status === 429)) {
    const seconds = Number(response.headers.get('retry-after') || 1)
    if (seconds > 0 && seconds <= 5) {
      await response.body?.cancel()
      await new Promise((resolve) => window.setTimeout(resolve, seconds * 1000 + Math.random() * 450))
      response = await send()
    }
  }
  if (!response.ok) {
    if (response.status === 401 && actor) window.dispatchEvent(new Event('creator-session-ended'))
    const result = await response.json().catch(() => ({}))
    throw Error(msg(result.error || '请求失败，请刷新后重试'))
  }
  return response.json()
}
export async function downloadZip(path: string, name: string) {
  const headers = new Headers()
  if (actor) headers.set('x-player', actor)
  const resp = await fetch('/api/v1/' + path, {
    headers,
    cache: 'no-store',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(90000),
  })
  if (resp.status === 401 && actor) window.dispatchEvent(new Event('creator-session-ended'))
  if (!resp.ok || !resp.headers.get('content-type')?.startsWith('application/zip'))
    throw Error('原包下载失败，请稍后重试')
  const url = URL.createObjectURL(await resp.blob())
  const link = node('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}
