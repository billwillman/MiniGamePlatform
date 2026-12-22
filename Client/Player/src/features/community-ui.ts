export function node<T extends keyof HTMLElementTagNameMap>(tag: T, cls = '', text = '') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}
export function button(label: string, fn: () => void | Promise<void>, cls = '') {
  const btn = node('button', cls, label)
  btn.type = 'button'
  btn.onclick = async () => {
    if (btn.disabled) return
    btn.disabled = true
    try {
      await fn()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      btn.disabled = false
    }
  }
  return btn
}
export function symbol(path: string) {
  const i = node('i')
  i.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    path +
    '"/></svg>'
  return i
}
const toast = node('div', 'social-toast')
toast.hidden = true
toast.setAttribute('role', 'status')
let timer: number
export function notify(message: string) {
  const active =
    document.querySelector('dialog.work-sheet[open]') ??
    document.querySelector('dialog[open]') ??
    document.body
  active.append(toast)
  toast.textContent = message
  toast.hidden = false
  clearTimeout(timer)
  timer = window.setTimeout(() => (toast.hidden = true), 3300)
}
