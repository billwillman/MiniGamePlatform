const paths = {
  history: '<path d="M3 4v5h5M3.6 8a9 9 0 1 1 .3 8.6M12 7v5l3.5 2.3"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.75"/><path d="M15.5 15.5 21 21"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 10-13h-8z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  keyboard:
    '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 15.5h8"/>',
  sound: '<path d="M3 9h4l5-5v16l-5-5H3zM16 8q3 4 0 8m3-11q6 7 0 14"/>',
  muted: '<path d="M3 9h4l5-5v16l-5-5H3zM16 10l5 5m-5 0 5-5"/>',
  heart:
    '<path d="M20.8 5.8a5.3 5.3 0 0 0-7.6 0L12 7l-1.2-1.2a5.3 5.3 0 0 0-7.6 7.5L12 21l8.8-7.7a5.3 5.3 0 0 0 0-7.5Z"/>',
  play: '<path d="M6 4q0-2 2-1l13 8q1.5 1 0 2L8 21q-2 1-2-1z" fill="currentColor" stroke="none"/>',
  exit: '<path d="M10 5H4v14h6m-2-7h13m-5-5 5 5-5 5"/>',
  trophy:
    '<path d="M6 4h12v5a6 6 0 0 1-12 0V4ZM6 6H2v1c0 3 2 5 5 5m11-6h4v1c0 3-2 5-5 5m-5 3v5m-4 1h8"/>',
  star: '<path fill="currentColor" d="m12 2 3 6.8 7 .8-5 5 1.25 7.2L12 18.3l-6.25 3.5L7 14.6l-5-5 7-.8Z"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="m5 5 14 14M5 19 19 5"/>',
  expand: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5"/>',
  shrink: '<path d="M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5"/>',
}
export function icon(el: Element, key: keyof typeof paths) {
  el.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    paths[key] +
    '</svg>'
}
export function mountIcons() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-icon]'))
    icon(el, el.dataset.icon as keyof typeof paths)
}
