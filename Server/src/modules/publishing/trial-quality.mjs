// Only a completed, cold browser measurement from this generation can qualify.
// Community publication still uses the functional trial result.
export function firstScreenQuality(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 1) return 'unknown'
  if (bytes > 4 * 1024 ** 2) return 'over'
  if (bytes >= 3 * 1024 ** 2) return 'warning'
  return 'ok'
}
