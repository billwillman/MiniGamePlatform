import test from 'node:test'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { read } from '../../Common/Tools/p28-measure.mjs'
import { fieldChecks, privateInputs, template, digest } from '../../Common/Tools/p28-field.mjs'
import { measured, verdict } from '../../Common/Tools/p28-review.mjs'
import { render } from '../../Common/Tools/p28-report.mjs'
const policy = await read('Server/deploy/p28-policy.json')
const example = await read('Server/deploy/p28-field.example.json')
const now = Date.UTC(2026, 10, 1)
const date = (ms) => new Date(now + ms).toISOString()
const build = 'a'.repeat(64),
  snapshot = 'b'.repeat(64),
  method = 'c'.repeat(64)
const sample = {
  schema: 'flipplay.device.v1',
  recorded: date(-500),
  game: 'webgl',
  snapshot,
  viewports: ['320 × 568', '568 × 320'],
  renderer: 'webgl2',
  seconds: 60,
  frames: 3600,
  fps: 60,
  frameP95Ms: 17,
  frameP99Ms: 18,
  readyMs: 70,
  firstDrawMs: 12,
  offline: 3,
  backgrounds: 1,
}
function exampleOnly() {
  const record = structuredClone(example)
  Object.assign(record, {
    buildId: build,
    snapshot,
    roster: { primary: 'private-a', backup: 'private-b', reviewer: 'private-c' },
    goals: {
      region: 'east',
      peakUsers: 100,
      roomPlayers: 60,
      startsPerSecond: 5,
      p95Ms: 100,
      p99Ms: 200,
      errorRatePct: 0.5,
      rtoSeconds: 120,
      rpoSeconds: 60,
      minFps: 45,
      frameP99Ms: 40,
      peakMiB: 250,
      unityWebGL: false,
    },
  })
  const data = { field: { value: record } }
  for (const [os, letter] of [
    ['android', 'd'],
    ['ios', 'e'],
  ]) {
    const hash = letter.repeat(64)
    Object.assign(record[os], {
      buildId: build,
      model: 'phone',
      os,
      browser: 'browser',
      operator: 'private-a',
      reference: 'private-path',
      physical: true,
      processPeakMiB: 210,
      sha256: hash,
    })
    data[os] = { hash, value: { ...sample, recorded: date(os === 'ios' ? -500 : -900) } }
  }
  for (const key of ['rooms', 'capacity', 'cloud', 'restore', 'canary', 'duty', 'rights']) {
    const row = record[key]
    Object.assign(row, {
      buildId: build,
      operator: 'private-c',
      observedAt: date(-1),
      reference: 'private-path',
    })
    for (const field in row) if (row[field] === false) row[field] = true
  }
  Object.assign(record.rooms, { participants: 2, settlements: 1 })
  Object.assign(record.capacity, {
    region: 'east',
    seconds: 65,
    peakUsers: 120,
    roomPlayers: 64,
    startsPerSecond: 6,
    errorRatePct: 0,
    p95Ms: 70,
    p99Ms: 150,
  })
  Object.assign(record.restore, { rtoSeconds: 30, rpoSeconds: 0 })
  Object.assign(record.canary, { minutes: 11, peakPercent: 5, finalPercent: 0 })
  return data
}
const checks = (input) => fieldChecks(input, build, snapshot, policy.field, now)
test('blank, missing, wrong candidate or empty snapshot cannot pass', () => {
  for (const input of [
    {},
    { field: { value: example } },
    { field: { value: { ...exampleOnly().field.value, buildId: method } } },
  ]) {
    const results = checks(input)
    assert(results.every((v) => v.status === 'pending'))
    assert.equal(verdict(build, now, [], results).release, 'HOLD')
  }
})
test('complete private evidence still needs a decision and does not leak into JSON or HTML', () => {
  const input = exampleOnly()
  const items = checks(input)
  assert.deepEqual(
    items.filter((i) => i.status !== 'verified').map((i) => i.key),
    ['unity'],
  )
  const r = verdict(build, now, [], items)
  assert.equal(r.release, 'REVIEW_REQUIRED')
  const failed = verdict(build, now, ['local failure'], items)
  assert.equal(failed.release, 'HOLD')
  assert.doesNotMatch(JSON.stringify(r) + render(failed), /private-/)
})
test('repeated or simulated phone data, stale records, incomplete rotation and wrong snapshot', () => {
  for (const mutate of [
    (x) => (x.ios.value.backgrounds = 0),
    (x) => (x.ios.value.simulated = true),
    (x) => (x.ios.value.viewports = ['390 × 844']),
    (x) => (x.ios.value.recorded = date(-169 * 3600000)),
    (x) => (x.ios.value.recorded = date(1)),
    (x) => (x.ios.hash = x.android.hash),
    (x) => (x.ios.value = { ...x.android.value }),
    (x) => (x.ios.value.snapshot = build),
    (x) => (x.ios.value.fps = 1),
    (x) => (x.ios.value.frameP99Ms = 60),
    (x) => (x.field.value.ios.processPeakMiB = 900),
    (x) => (x.ios.value.seconds = 40),
  ]) {
    const data = exampleOnly()
    mutate(data)
    assert.equal(checks(data).find((i) => i.key === 'ios').status, 'pending')
  }
})
test('independence, regional capacity, rollback and recovery conditions are mandatory', () => {
  for (const [key, patch] of [
    ['roster', { backup: ' PRIVATE-A ' }],
    ['duty', { operator: 'private-b' }],
    ['capacity', { p99Ms: 250 }],
    ['capacity', { region: 'other' }],
    ['capacity', { roomPlayers: 40 }],
    ['canary', { finalPercent: 1 }],
    ['canary', { peakPercent: 0 }],
    ['canary', { peakPercent: 11 }],
    ['cloud', { observedAt: date(100) }],
    ['rooms', { settlements: 2 }],
    ['restore', { rpoSeconds: 80 }],
    ['rights', { media: false }],
    ['goals', { unityWebGL: true }],
  ]) {
    const data = exampleOnly()
    Object.assign(data.field.value[key], patch)
    assert.equal(checks(data).find((i) => i.key === (key === 'goals' ? 'unity' : key)).status, 'pending')
  }
})
test('field template is write-once and files have a size limit and an exact digest', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'p28-field-check-'))
  try {
    const target = await template(dir, build, snapshot)
    const file = join(target, 'field.json')
    const f = await read(file)
    assert.equal(f.buildId, build)
    assert.equal(f.ios.buildId, build)
    assert.equal(f.snapshot, snapshot)
    await writeFile(file, 'invalid')
    await template(dir, build, snapshot)
    assert.equal(await readFile(file, 'utf8'), 'invalid')
    await writeFile(join(target, 'ios.json'), JSON.stringify('x'.repeat(256 * 1024)))
    const input = JSON.stringify(sample)
    await writeFile(join(target, 'android.json'), input)
    const selected = await privateInputs(target)
    assert.deepEqual(Object.keys(selected), ['android'])
    assert.equal(selected.android.hash, digest(input))
    assert.equal(verdict(build, now, [], []).release, 'HOLD')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
const timing = (requests) => ({ requests, p50: 10, p95: 12, p99: 17, max: 18 })
function measuredFixture() {
  return {
    complete: true,
    buildId: build,
    method,
    start: date(-100000),
    end: date(-10),
    server: {
      snapshot,
      hotspot: {
        lanes: 24,
        nodes: 2,
        unexpected: 0,
        committed: 20,
        conflicts: 220,
        backlog: 6,
        passed: 6,
        overlapped: 5,
        queueMs: 1500,
        reads: timing(240),
        writes: timing(240),
      },
      failover: {
        cold: timing(24),
        reconnect: timing(24),
        survivorMs: 100,
        timeline: ['drain', 'single-node', 'restart', 'settled'].map((event, i) => ({
          event,
          ms: i * 100,
        })),
      },
      recovery: {
        tables: 9,
        dumpBytes: 1000,
        objects: 35,
        bytes: 100,
        unchanged: true,
        reauthenticated: true,
        settlements: 1,
        restoredNodes: 2,
        before: 20,
        after: 21,
        retired: { player_sessions: 1, login_challenges: 1 },
        backupMs: 20,
        restoreMs: 1000,
      },
    },
    devices: ['chromium', 'webkit'].map((engine) => ({
      engine,
      simulated: true,
      retained: true,
      delayMs: 240,
      pixels: Array(6).fill(0.05),
      sample: { ...sample, simulated: true },
      resumeMs: [12, 20, 100],
    })),
  }
}
test('missing, inconsistent or expired local evidence blocks review', () => {
  const check = (d) => measured(d, { build, snapshot, method, now, age: 24, plan: policy.local })
  assert.deepEqual(check(measuredFixture()), [])
  for (const mutate of [
    (x) => (x.complete = false),
    (x) => (x.method = build),
    (x) => (x.start = date(-25 * 3600000)),
    (x) => (x.end = date(12)),
    (x) => (x.server.snapshot = build),
    (x) => (x.server.hotspot.overlapped = 0),
    (x) => (x.server.hotspot.committed = 21),
    (x) => (x.server.hotspot.writes.p99 = 503),
    (x) => x.server.failover.timeline.reverse(),
    (x) => (x.server.recovery.settlements = 2),
    (x) => (x.server.recovery.after = 20),
    (x) => (x.server.recovery.retired.player_sessions = 0),
    (x) => (x.devices[1].pixels[2] = 0),
    (x) => (x.devices[1].resumeMs[0] = 10000),
    (x) => (x.devices[1].engine = 'chromium'),
  ]) {
    const d = measuredFixture()
    mutate(d)
    assert(check(d).length > 0, String(mutate))
  }
})
