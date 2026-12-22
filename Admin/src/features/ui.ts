const paths = {
  lock: 'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  unlock:
    'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0M12 14v3',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5',
  search: 'M17 10a7 7 0 1 1-14 0a7 7 0 0 1 14 0Zm-2 5 6 6',
  external: 'M6 18 18 6M7 6h11v11',
  close: 'M6 6l12 12M6 18 18 6',
  play: 'M6 4q0-2 2-1l12 8q1 1 0 2L8 21q-2 1-2-1Z',
  chevron: 'm9 6 6 6-6 6',
  history: 'M3 10a9 9 0 1 1 2 8M3 4v6h6m3-3v6l3 2',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5m-9 5v10M8 4l9 5',
  check: 'm4 12 5 5L20 6',
}
export const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!
export function el<T extends keyof HTMLElementTagNameMap>(tag: T, cls = '', text = '') {
  const n = document.createElement(tag)
  n.className = cls
  n.textContent = text
  return n
}
export function icon(name: keyof typeof paths) {
  const i = el('i')
  i.innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="' +
    (name === 'play' ? 'currentColor' : 'none') +
    '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    paths[name] +
    '"/></svg>'
  return i
}
document
  .querySelectorAll<HTMLElement>('[data-icon]')
  .forEach((n) => n.replaceWith(icon(n.dataset.icon as keyof typeof paths)))
export function button(label: string, fn: () => void, cls = '') {
  const b = el('button', cls, label)
  b.onclick = fn
  return b
}
const modal = $<HTMLDialogElement>('dialog')
export const body = $('#body'),
  actions = $('#actions'),
  feedback = $('#feedback')
let dispose: (() => void) | undefined
export function close() {
  dispose?.()
  dispose = undefined
  modal.close()
}
$('#close').onclick = close
modal.oncancel = (e) => {
  e.preventDefault()
  if (!modal.hasAttribute('aria-busy')) close()
}
export function open(title: string, cleanup?: () => void) {
  close()
  dispose = cleanup
  $('#dialogTitle').textContent = title
  body.replaceChildren()
  actions.replaceChildren()
  feedback.textContent = ''
  modal.showModal()
  modal.scrollTop=0
}
export async function submit(fn: () => Promise<void>) {
  if (modal.hasAttribute('aria-busy')) return
  feedback.textContent = ''
  modal.setAttribute('aria-busy', 'true')
  modal.inert = true
  try {
    await fn()
  } catch (e) {
    feedback.textContent = (e as Error).message
  } finally {
    modal.inert = false
    modal.removeAttribute('aria-busy')
  }
}
let timeout: number
export function notify(message: string) {
  const n = $('#notice')
  n.textContent = message
  n.hidden = false
  clearTimeout(timeout)
  timeout = window.setTimeout(() => (n.hidden = true), 3500)
}
export function size(bytes: number) {
  return bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'
}
