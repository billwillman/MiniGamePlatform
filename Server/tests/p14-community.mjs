import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// Isolated fixtures provided by the P18 harness. Exercise the public HTTP
// boundary including session cookies and separate operator credentials.
export async function testCommunity({ player, admin, key, a, b, game }) {
  async function request(path, user, body, status = 200) {
    const operator = path.startsWith('/admin/')
    const origin = operator ? admin : player
    const headers = { Origin: new URL(origin).origin }
    if (operator && user) headers.Authorization = 'Bearer ' + key
    if (!operator && user) Object.assign(headers, { Cookie: user.cookie, 'X-Player': user.id })
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const url = new URL('/api/v1' + (operator ? '' : '/player') + path, origin)
    const response = await fetch(url, {
      headers,
      method: body === undefined ? 'GET' : 'POST',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    })
    const result = await response.json()
    assert.equal(
      response.status,
      status,
      path + ' returned ' + response.status + ' ' + (result.error || ''),
    )
    return result
  }
  const profile = (id) => '/social/players/' + id
  const comments = '/social/games/' + game + '/comments'
  const reports = '/admin/operations/social/reports'
  const inbox = '/social/inbox'
  const parallel = (fn) => Promise.all(Array.from({ length: 8 }, fn))
  const catalog = await request('/social/discover?q=' + encodeURIComponent(game))
  const current = catalog.items.find((item) => item.id === game)
  assert.ok(current, 'live game should be discoverable')
  const filtered = await request('/social/discover?genre=' + encodeURIComponent(current.genre))
  assert.ok(filtered.items.length && filtered.items.every((item) => item.genre === current.genre))
  assert.ok((await request('/social/discover')).genres.includes(current.genre))
  await request('/social/discover?before=abc', null, undefined, 400)
  await request('/social/discover?channel=following', null, undefined, 401)
  const card = await request(profile(a.id))
  assert.ok(!('email' in card) && !('favorites' in card))
  await request(inbox, null, undefined, 401)
  await request(profile(a.id) + '/follow', null, { on: true }, 401)
  await request(profile(a.id) + '/follow', a, { on: true }, 400)
  const pair = profile(b.id)
  const initial = await request(pair, a)
  await parallel(() => request(pair + '/follow', a, { on: true }))
  assert.equal((await request(pair, a)).followers, initial.followers + 1)
  assert.equal(
    (await request(profile(a.id) + '/following', a)).items.filter((item) => item.id === b.id).length,
    1,
  )
  assert.equal(
    (await request(pair + '/followers', b)).items.filter((item) => item.id === a.id).length,
    1,
  )
  const notices = await request(inbox, b)
  const follow = notices.items.filter((item) => item.kind === 'follow' && item.actor.id === a.id)
  assert.equal(follow.length, 1)
  assert.equal(follow[0].unread, true)
  const ack = { ids: [follow[0].id] }
  await request(inbox + '/read', a, ack)
  assert.ok((await request(inbox, b)).items.find((item) => item.id === follow[0].id).unread)
  await request(inbox + '/read', b, ack)
  assert.equal((await request(inbox, b)).items.find((item) => item.id === follow[0].id).unread, false)

  const token = randomUUID()
  const root = await request(comments, b, { body: '测试评论 ' + token, request: randomUUID() })
  const reply = { body: '测试回复 ' + token, parent: root.id, request: randomUUID() }
  const responses = await parallel(() => request(comments, a, reply))
  assert.equal(new Set(responses.map((row) => row.id)).size, 1)
  await request(comments, a, { ...reply, body: '其他内容' }, 409)
  await request(comments, a, { ...reply, parent: randomUUID(), request: randomUUID() }, 404)
  const thread = await request(comments, b)
  assert.equal(thread.items.filter((item) => item.parent === root.id).length, 1)
  const messages = await request(inbox, b)
  assert.equal(
    messages.items.filter((item) => item.kind === 'reply' && item.body === reply.body).length,
    1,
  )
  const reportComment = '/games/' + game + '/comments/' + responses[0].id + '/report'
  await request(reportComment, b, {})
  assert.ok((await request(comments, b)).items.find((item) => item.id === responses[0].id).reported)
  const moderate = '/admin/operations/comments/' + root.id
  await request(moderate, true, { hidden: true })
  assert.equal(
    (await request(comments, b)).items.some((item) => item.parent === root.id),
    false,
  )
  assert.equal(
    (await request(inbox, b)).items.some((item) => item.body === reply.body),
    false,
  )
  await request(moderate, true, { hidden: false })
  await request(pair + '/report', a, { reason: '测试举报 ' + token })
  const review = (await request(reports, true)).find(
    (item) => item.target === b.id && item.reason.includes(token),
  )
  assert.ok(review)
  await request(reports + '/' + review.id, true, { hidden: false })
  await request(reports + '/' + review.id, true, { hidden: false }, 409)
  await request(pair + '/report', a, { reason: '限制测试 ' + token })
  const restricted = (await request(reports + '?after=' + review.id, true)).find(
    (item) => item.target === b.id,
  )
  assert.ok(restricted)
  const decision = reports + '/' + restricted.id
  await request(decision, true, { hidden: true })
  await request(decision, true, { hidden: false }, 409)
  await request(pair, a, undefined, 404)
  await request(comments, b, { body: '限制期间无权发言', request: randomUUID() }, 403)
  assert.ok((await request(reports + '?hidden=1', true)).some((item) => item.id === restricted.id))
  await request(decision, true, { hidden: false, restore: true })
  assert.equal((await request(pair, a)).id, b.id)
  await request(profile(a.id) + '/follow', b, { on: true })
  await request(pair + '/block', a, { on: true })
  await request(pair + '/follow', a, { on: true }, 403)
  await request(profile(a.id) + '/follow', b, { on: true }, 403)
  await request(profile(a.id), b, undefined, 404)
  await request(profile(a.id) + '/blocked', b, undefined, 403)
  assert.ok((await request(profile(a.id) + '/blocked', a)).items.some((item) => item.id === b.id))
  await request(comments, a, { ...reply, request: randomUUID() }, 403)
  assert.equal(
    (await request(inbox, b)).items.some((item) => item.actor.id === a.id),
    false,
  )
  assert.equal(
    (await request('/games/' + game + '/community', a)).comments.some((item) => item.id === root.id),
    false,
  )
  assert.equal(
    (await request(comments, b)).items.some((item) => item.parent === root.id),
    false,
  )
  await request(pair + '/block', a, { on: false })
  assert.equal((await request(pair, a)).followers, initial.followers)
  assert.equal((await request(profile(a.id), b)).followed, false)
  console.log('P14–15 discovery, follow, reply, inbox, moderation and blocks OK')
}
