import { webkit, chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { writeFile, mkdir } from 'node:fs/promises'
import { temporary } from '../../../../Server/tests/p39-cluster.mjs'
import { mobileSoak } from './p28-mobile.mjs'
import { benchmark } from './race-benchmark.mjs'
const quick = process.argv.includes('--quick')
const folder = quick ? 'test-results/p50/probe' : 'test-results/p50/perf'
await mkdir(folder, { recursive: true })
const results = []
const output = folder + '/results.json'
await writeFile(output, JSON.stringify({ complete: false }))
const duration = quick ? 10 : 20
for (const phase of process.argv.includes('--compare') ? ['p39', 'p50'] : ['p50']) {
  await temporary(
    6540,
    async (app) => {
      const site = app.origins[0]
      for (const browser of quick ? [webkit] : [webkit, chromium])
        await benchmark(browser, site, phase, folder, duration, results)
      if (phase === 'p50') {
        const rotated = quick
          ? []
          : await mobileSoak(site, folder, { rotationCycles: 3, mobileSeconds: 60 })
        for (const row of rotated) {
          assert(row.resumeMs.every((ms) => ms <= 8000))
          assert.equal(row.sample.snapshot, results.at(-1).sample.snapshot)
          assert.equal(row.sample.renderer, 'webgl2')
        }
        await writeFile(
          output,
          JSON.stringify({ complete: !quick, simulated: true, duration, results, rotated }, null, 2),
        )
        console.log(
          'rotation, touch, recovery',
          rotated.map((d) => [d.engine, d.sample.fps, d.sample.frameP99Ms]),
        )
      }
    },
    { p50: phase === 'p50' },
  )
}
