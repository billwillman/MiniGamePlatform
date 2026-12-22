// Routing preference only. Never use this untrusted bucket for permissions or identity.
export function percentage(raw) {
  const value = String(raw ?? '0')
  return /^(?:[0-9]|10)$/.test(value) ? Number(value) : 0
}
export function assignment(method, path, cookies, raw, secure = true) {
  const share = percentage(raw)
  const eligible =
    /^\/api\/v1\/player\/(?:me|career|recent|leaderboards\/[\w-]+|games\/[\w-]+\/(?:community|saves\/[\w-]+))$/
  if (!share || method !== 'GET' || !eligible.test(path)) return { candidate: false }
  const name = secure ? '__Host-fp-bucket' : 'fp-bucket'
  const saved = (cookies || '')
    .split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(name + '='))
    ?.slice(name.length + 1)
  const known = saved !== undefined && /^(?:0|[1-9]\d?)$/.test(saved)
  const bucket = known ? Number(saved) : Math.floor(Math.random() * 100)
  return {
    candidate: bucket < share,
    cookie: known
      ? undefined
      : name +
        '=' +
        bucket +
        '; Path=/; Max-Age=86400; HttpOnly; SameSite=Strict' +
        (secure ? '; Secure' : ''),
  }
}
