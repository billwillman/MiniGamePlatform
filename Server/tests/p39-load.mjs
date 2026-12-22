import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { temporary } from './p39-cluster.mjs'
import { capacity } from './p10-capacity.mjs'

const p50 = process.argv.includes('--p50')
const rollout = { percent: 0 }
const plan = [
  { name: 'warm', parallel: 8, pauseMs: 35, seconds: 5 },
  { name: 'steady', parallel: 24, pauseMs: 35, seconds: 60 },
  { name: 'burst', parallel: 48, pauseMs: 12, seconds: 10 },
]
await temporary(
  p50 ? 6570 : 5970,
  async (app, root) => {
    const file = p50 ? 'test-results/p50/capacity.json' : 'test-results/p39/capacity.json'
    const start = new Date()
    await writeFile(file, JSON.stringify({ start, complete: false }))
    const result = await capacity(app, root, rollout, plan)
    for (const p of result.phases) {
      assert(p.requests > 0 && p.seconds >= plan.find((x) => x.name === p.name).seconds)
      assert.equal(p.errors, 0)
      assert(p.p95 <= 250 && p.p99 <= 500, p.name + ' latency budget')
      assert(p.hits['node-1'] > 0 && p.hits['node-2'] > 0)
      assert(Object.values(p.endpoints).every((e) => e.requests > 0 && e.errors === 0))
    }
    assert.deepEqual(result.distribution, [0, 1, 5, 10, 0])
    assert(result.writes > 0 && result.reconciled && result.rollback && result.failover)
    await writeFile(
      file,
      JSON.stringify({ start, end: new Date(), complete: true, simulated: true, result }, null, 2),
    )
  },
  { rollout, p50 },
)
