import { isCatalog, type Catalog } from '@mini/contracts'

// Keep only the last validated public index for this tab. Every selection still
// reaches the publisher, including when the next game has already initialized.
export let monitored = false
export let lab = 'P9'
let current: { etag: string; data: Catalog } | undefined
let pending: Promise<unknown> | undefined
async function revalidate() {
  const cached = current
  const response = await fetch('/catalog.json', {
    credentials: 'omit',
    signal: AbortSignal.timeout(6000),
    cache: 'no-store',
    headers: cached ? { 'If-None-Match': cached.etag } : {},
  })
  lab =
    import.meta.env.VITE_P50 === '1'
      ? 'P50'
      : import.meta.env.VITE_P39 === '1'
        ? 'P39'
        : import.meta.env.VITE_NEXT === '1'
          ? 'P27'
          : import.meta.env.VITE_MULTIPLAYER === '1'
            ? 'P19'
            : import.meta.env.VITE_PHASE === 'p20'
              ? 'P20'
              : import.meta.env.VITE_PHASE === 'p18'
                ? 'P18'
                : response.headers.get('x-flipplay-lab') === 'P10'
                  ? 'P10'
                  : 'P9'
  monitored = response.headers.has('x-flipplay-instance')
  if (cached && response.status === 304) return cached.data
  if (!response.ok) throw Error('Catalog unavailable')
  const data: unknown = await response.json()
  const etag = response.headers.get('ETag')
  current =
    etag && isCatalog(data) && 'delivery' in data && data.delivery === 1 ? { etag, data } : undefined
  return data
}
export function fetchIndex() {
  pending ??= revalidate().finally(() => {
    pending = undefined
  })
  return pending
}
