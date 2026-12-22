// Delivery transport is intentionally separate. Display only platform-defined topics and paths.
self.addEventListener('push', (event) => {
  let data
  try {
    data = event.data?.json()
  } catch {
    return
  }
  if (
    !data ||
    !['wish', 'duel'].includes(data.topic) ||
    typeof data.id !== 'string' ||
    !/^\d{1,18}$/.test(data.id)
  )
    return
  event.waitUntil(
    self.registration.showNotification('FlipPlay', {
      body: data.topic === 'duel' ? '面对面对局已结束' : '你关注的愿望有了新作品',
      tag: 'fp-' + data.topic + '-' + data.id,
      data: { channel: 'fp-alert' },
    }),
  )
})
self.addEventListener('notificationclick', (event) => {
  if (event.notification.data?.channel !== 'fp-alert') return
  event.notification.close()
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const player = windows.find(
        (c) => new URL(c.url).origin === self.location.origin && new URL(c.url).pathname === '/',
      )
      if (player) return player.focus()
      return self.clients.openWindow('/')
    })(),
  )
})
