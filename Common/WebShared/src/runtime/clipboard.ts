// Use the visible field inside the active dialog so manual copying still works.
export async function copyText(source: HTMLElement): Promise<boolean> {
  const input = source instanceof HTMLInputElement
  const text = input ? source.value : source.textContent
  if (!text) return false

  let legacy = false
  try {
    if (typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
    legacy = true
  } catch {
    // Respect denied clipboard access and leave the text selected instead.
  }
  if (!source.isConnected) return false
  try {
    if (input) {
      source.focus({ preventScroll: true })
      source.select()
      if (source.selectionStart !== 0 || source.selectionEnd !== text.length) return false
    } else {
      const selection = window.getSelection()
      if (!selection) return false
      selection.selectAllChildren(source)
      if (selection.toString() !== text) return false
    }
    return legacy && document.execCommand('copy')
  } catch {
    return false
  }
}
