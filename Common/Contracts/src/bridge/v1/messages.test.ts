import { test, expect } from '@playwright/test'
import { isHello, readGameEvent, readCommand } from './messages'
import { isManifest } from '../../manifest/v1/manifest'

test('SDK 2.0 扩展保持 v1 握手，清单不接受重复榜单或无效成就', () => {
  const game = {
    id: 'demo',
    title: '标题',
    version: 1,
    hint: '点击',
    genre: '测试',
    accent: '#aabbff',
    takeover: 'fresh',
  }
  const board = { id: 'rank', title: '积分', order: 'desc', maxScore: 10 }
  const award = { id: 'gold', title: '冠军', board: 'rank', threshold: 8 }
  const sdk = { version: 2, boards: [board], achievements: [award], levels: [], gamepad: true }
  expect(isManifest({ ...game, sdk })).toBe(true)
  for (const bad of [
    { version: 3 },
    { gamepad: 'yes' },
    { boards: [board, board] },
    { boards: [{ ...board, order: 'new' }] },
    { achievements: [{ ...award, threshold: 11 }] },
    { achievements: [{ ...award, board: 'unknown' }] },
    { levels: new Array(32) },
    { levels: [{ id: 'a/b', title: '无效' }] },
    { private: true },
  ])
    expect(isManifest({ ...game, sdk: { ...sdk, ...bad } })).toBe(false)
  const body = { type: 'ready', progress: true }
  expect(readGameEvent({ version: 1, session: 'a', body }, 'a')).toEqual(body)
  expect(readGameEvent({ version: 1, session: 'a', body: { ...body, sdk: 2 } }, 'a')).toEqual({
    ...body,
    sdk: 2,
  })
})

test('SDK 请求剥离身份和局号，拒绝错误会话、无效响应与手柄越界值', () => {
  const attempt = '01234567-0123-0123-0123-0123456789ab'
  const base = { version: 1, session: 'a' }
  const request = { kind: 'score', board: 'rank', score: 7 }
  const body = { type: 'platform', attempt, requestId: 1, request }
  const packet = {
    ...base,
    body: { ...body, request: { ...request, run: 'foreign', owner: 'invalid' } },
  }
  expect(readGameEvent(packet, 'a')).toEqual(body)
  expect(readGameEvent(packet, 'b')).toBeUndefined()
  for (const invalid of [{ score: NaN }, { score: -1 }, { board: 'bad/id' }, { kind: 'unknown' }])
    expect(
      readGameEvent({ ...base, body: { ...body, request: { ...request, ...invalid } } }, 'a'),
    ).toBeUndefined()
  const reply = {
    type: 'platform',
    attempt,
    requestId: 1,
    result: { kind: 'score', best: 9, unlocked: ['gold'] },
  }
  expect(readCommand({ ...base, body: reply }, 'a')).toEqual(reply)
  expect(
    readCommand({ ...base, body: { ...reply, result: { ...reply.result, best: 1.2 } } }, 'a'),
  ).toBeUndefined()
  const pad = { type: 'gamepad', attempt, state: { connected: true, axes: [1, -1], buttons: [0.2] } }
  expect(readCommand({ ...base, body: pad }, 'a')).toEqual(pad)
  for (const invalid of [
    { axes: [NaN] },
    { buttons: [1.1] },
    { axes: new Array(4) },
    { buttons: Array(18).fill(0) },
  ])
    expect(
      readCommand({ ...base, body: { ...pad, state: { ...pad.state, ...invalid } } }, 'a'),
    ).toBeUndefined()
})

test('仅接受当前会话的已知消息和正常输入坐标', () => {
  const message = { version: 1, session: 'a', body: { type: 'state', mode: 'play', score: 15 } }
  expect(readGameEvent(message, 'a')).toEqual(message.body)
  expect(readGameEvent(message, 'b')).toBeUndefined()
  expect(readGameEvent({ ...message, version: 2 }, 'a')).toBeUndefined()
  expect(readGameEvent({ ...message, body: { ...message.body, score: NaN } }, 'a')).toBeUndefined()
  expect(readGameEvent({ ...message, body: { type: 'unknown' } }, 'a')).toBeUndefined()
  expect(isHello({ ...message, type: 'connect' })).toBe(false)
  const input = { type: 'input', phase: 'down', point: { x: 0, y: 1 } }
  expect(readCommand({ ...message, body: input }, 'a')).toEqual(input)
  input.point.x = 2
  expect(readCommand({ ...message, body: input }, 'a')).toBeUndefined()
  expect(readCommand(null, 'a')).toBeUndefined()
})

test('清单需要明确标注版本与接管模式', () => {
  const game = {
    id: 'demo',
    title: '标题',
    version: 1,
    hint: '点击',
    genre: '测试',
    accent: '#aabbff',
    takeover: 'fresh',
  }
  expect(isManifest(game)).toBe(true)
  expect(isManifest({ ...game, id: 'bad/id' })).toBe(false)
  expect(isManifest({ ...game, takeover: 'maybe' })).toBe(false)
  expect(isManifest({ ...game, version: 2 })).toBe(false)
})

test('限时挑战仅能从新局开始，计时和成绩消息按会话与数值范围校验', () => {
  const attempt = '01234567-0123-0123-0123-0123456789ab'
  const body = { type: 'run', mode: 'play', muted: true, fresh: true, challengeMs: 20000, attempt }
  const envelope = { version: 1, session: 'current', body }
  expect(readCommand(envelope, 'current')).toEqual(body)
  for (const invalid of [
    { restore: '{}' },
    { mode: 'demo' },
    { fresh: false },
    { attempt: undefined },
    { challengeMs: 2 },
    { challengeMs: Infinity },
  ]) {
    expect(readCommand({ ...envelope, body: { ...body, ...invalid } }, 'current')).toBeUndefined()
  }
  const tick = { type: 'challenge', attempt, score: 5, remainingMs: 0 }
  expect(readGameEvent({ ...envelope, body: tick }, 'current')).toEqual(tick)
  expect(readGameEvent({ ...envelope, body: tick }, 'old')).toBeUndefined()
  for (const invalid of [
    { score: -1 },
    { score: 3.5 },
    { remainingMs: -1 },
    { remainingMs: 180001 },
    { attempt: '' },
  ]) {
    expect(readGameEvent({ ...envelope, body: { ...tick, ...invalid } }, 'current')).toBeUndefined()
  }
})
test('验收帧间隔按会话、条数和数值范围校验', () => {
  const read = (intervals: unknown) =>
    readGameEvent({ version: 1, session: 'a', body: { type: 'frames', intervals } }, 'a')
  expect(read([16, 17])).toEqual({ type: 'frames', intervals: [16, 17] })
  for (const invalid of [[], new Array(4), [0], [NaN], [Infinity], [-1], [60001], Array(241).fill(17)])
    expect(read(invalid)).toBeUndefined()
  expect(
    readCommand(
      {
        version: 1,
        session: 'a',
        body: { type: 'run', mode: 'play', fresh: false, muted: true, measure: 'yes' },
      },
      'a',
    ),
  ).toBeUndefined()
})
