import { webkit, chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { writeFile, mkdir } from 'node:fs/promises'
import { temporary } from '../../../../Server/tests/p39-cluster.mjs'
import { mobileSoak } from './p28-mobile.mjs'

const folder = 'test-results/p39/perf'
await mkdir(folder, { recursive: true })
const results = []
const duration = Number(process.env.P29_SECONDS ?? 20)
assert(Number.isInteger(duration) && duration >= 10 && duration <= 120)
import { benchmark as race } from './race-benchmark.mjs'
const benchmark = (engine, site, phase) => race(engine, site, phase, folder, duration, results)
const path = folder + '/results.json'
await writeFile(path, '{"complete":false}')
if (process.argv.includes('--compare')) {
  await temporary(
    5950,
    async (app) => {
      for (const engine of [webkit, chromium]) await benchmark(engine, app.origins[0], 'p28')
    },
    { p39: false },
  )
}
await temporary(5950, async (app) => {
  const site = app.origins[0]
  for (const engine of [webkit, chromium]) await benchmark(engine, site, 'p39')
  const mobileSeconds = Math.max(60, duration)
  const rotated = await mobileSoak(site, folder, { rotationCycles: 3, mobileSeconds })
  assert(rotated.every((d) => d.resumeMs.every((ms) => ms <= 8000)))
  if (process.argv.includes('--compare')) {
    for (const engine of [webkit, chromium]) {
      const [a, b] = results.filter((r) => r.engine === engine.name())
      assert.equal(a.version, b.version)
      assert.equal(a.sample.renderer, b.sample.renderer)
      assert.notEqual(a.sample.snapshot, b.sample.snapshot)
    }
  }
  assert(rotated.every((d) => d.sample.snapshot === results.at(-1).sample.snapshot))
  await writeFile(
    path,
    JSON.stringify({ complete: true, duration, mobileSeconds, results, rotated }, null, 2),
  )
  console.log(
    'PASS touch, composite, rotation, resume',
    rotated.map((d) => [d.engine, d.sample.fps]),
  )
})
