import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'vite'
import { test } from 'node:test'

const result = await build({
  configFile: false,
  logLevel: 'error',
  build: { ssr: 'Common/Contracts/src/index.ts', write: false, target: 'node20' },
})
const { isManifest, isPlatformResult, localizeGame, validContext } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.output[0].code).toString('base64')
)
const sample = JSON.parse(await readFile('Client/Samples/comet/game.json', 'utf8'))

test('SDK score and progress bounds agree with manifest limits', () => {
  const boards = Array.from({ length: 16 }, (_, i) => ({ ...sample.sdk.boards[0], id: 'board-' + i }))
  const achievements = Array.from({ length: 32 }, (_, i) => ({
    ...sample.sdk.achievements[0],
    id: 'badge-' + i,
    board: 'board-' + (i % 16),
  }))
  const sdk = { ...sample.sdk, boards, achievements }
  assert.ok(isManifest({ ...sample, sdk }))
  for (const invalid of [
    { boards: [...boards, { ...boards[0], id: 'extra' }] },
    { achievements: [...achievements, { ...achievements[0], id: 'extra' }] },
    { ruleVersion: 0 },
    { ruleVersion: 1.5 },
    { ruleVersion: '2' },
  ])
    assert.equal(isManifest({ ...sample, sdk: { ...sdk, ...invalid } }), false)
  for (const kind of ['score', 'progress']) {
    const full = { kind, ruleVersion: 1, best: 5, levels: [], unlocked: achievements.map((a) => a.id) }
    assert.ok(isPlatformResult(full))
    assert.equal(isPlatformResult({ ...full, unlocked: [...full.unlocked, 'extra'] }), false)
  }
})
test('Fixed server templates and explicit capability declarations', () => {
  assert.ok(isManifest(sample))
  const spec = sample.multiplayer
  for (const patch of [
    { seats: 1 },
    { seats: 33 },
    { seats: 2.5 },
    { hz: 0 },
    { hz: 31 },
    { hz: 1.5 },
    { script: 'server.js' },
    { template: 'script' },
  ])
    assert.equal(isManifest({ ...sample, multiplayer: { ...spec, ...patch } }), false)
  assert.equal(isManifest({ ...sample, offline: 'allow' }), false)
  assert.ok(isManifest({ ...sample, multiplayer: { template: 'rally-v1', seats: 2 } }))
  assert.ok(isManifest({ ...sample, multiplayer: { ...spec, seats: 2, hz: 1 } }))
  assert.ok(
    validContext({
      language: 'ja',
      gamepad: false,
      solo: false,
      offline: false,
      supported: true,
      inputs: sample.inputs,
    }),
  )
  const locales = { en: { title: 'Comet', hint: 'Run' } }
  assert.equal(localizeGame({ ...sample, locales }, 'ja-JP').title, 'Comet')
  assert.equal(localizeGame({ ...sample, locales }, 'zh-CN').title, sample.title)
})
