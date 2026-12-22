import { execFileSync } from 'node:child_process'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const out = 'test-results/p50/'
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const digest = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
const suite = { start: new Date(), complete: false, steps: [], skipped: [], publicRelease: 'HOLD' }
await mkdir(out, { recursive: true })
async function save() {
  await writeFile(out + 'suite.json', JSON.stringify(suite, null, 2))
}
const quick = process.argv.includes('--quick')
async function run(...args) {
  const t = performance.now(),
    step = { args, pass: false }
  suite.steps.push(step)
  console.log('Running', ...args)
  await save()
  try {
    execFileSync(process.execPath, args, { stdio: 'inherit', windowsHide: true })
    step.pass = true
  } finally {
    step.seconds = Math.round((performance.now() - t) / 100) / 10
    await save()
  }
}
await save()
for (const p of ['Server/dist-p50/staging.mjs', 'Client/Player/dist-p50/index.html'])
  assert(existsSync(p), '请先执行 pnpm run build:p50')
await run('--test', 'Server/tests/p30-quality.test.mjs', 'Server/tests/p34-contracts.mjs')
for (const name of ['p41-creator', 'p42-identity', 'p48-recovery', 'p49-native'])
  await run('Server/tests/' + name + '.mjs')
await run('Server/tests/p39-services.mjs', '--p50')
if (quick) suite.skipped.push('continuous switches', 'rendering', 'load', 'cold starts')
else {
  await run('Common/Tools/engine-parts/test.mjs')
  const unity = ['star-probe', 'star-unpacked'].every((name) =>
    existsSync(out + 'unity/' + name + '.zip'),
  )
  if (unity) await run('Server/tests/p50-unity.mjs')
  else suite.skipped.push('Unity export missing, see docs/P50_Unity.md')
  await run('Server/tests/p40-switch.mjs')
  await run(
    'Client/Player/tests/integration/p40-perf.mjs',
    ...(process.argv.includes('--compare') ? ['--compare'] : []),
  )
  await run('Server/tests/p39-load.mjs', '--p50')
  const compact = 'test-results/p40/samples/moonhop.zip'
  const godot = existsSync(compact) && existsSync('Server/dist-p39/samples/moonhop.zip')
  if (godot) {
    await run('Server/tests/p30-engine.mjs', '--p40')
    assert.equal(
      await digest(compact),
      await digest('Server/dist-p50/samples/moonhop.zip'),
      '已验证新样例，请重新执行 build:p50',
    )
  } else suite.skipped.push('Godot P39/P40 archive comparison, see docs/P40_P50_Integration.md')
  const report = await read(out + 'perf/results.json')
  const switches = await read(out + 'switch/results.json')
  const cpu = report.rotated.find((row) => row.engine === 'chromium').sample
  const wk = report.rotated.find((row) => row.engine === 'webkit').sample
  const cold = godot ? await read('test-results/p40/checks/windows.json') : null
  const star = unity ? (await read(out + 'unity/checks.json'))['star-probe'] : null
  suite.targets = {
    webkit: wk.fps >= 30,
    chromium: cpu.fps >= 60,
    firstScreen: cold?.summary.firstScreenTarget ?? null,
    unityFirstScreen: star ? star.status === 'pass' && star.report.bytes < 3 * 1024 ** 2 : null,
    constrained: cold ? cold.complete && cold.summary.over5000 === 0 : null,
    switches:
      switches.complete &&
      switches.runs.length === 2 &&
      switches.runs.every((r) => r.rows.length >= 51 && r.data.peak === 1),
  }
  suite.metrics = {
    webkit: wk.fps,
    chromium: cpu.fps,
    cold: cold?.summary,
    switches: switches.runs.map((r) => r.rows.length - 1),
  }
  await save()
  if (process.argv.includes('--strict'))
    assert(Object.values(suite.targets).every(Boolean), '尚有性能目标未通过')
}
suite.complete = true
suite.end = new Date()
await save()
console.log('P50 local suite completed. Publication remains on hold.', suite.targets, suite.skipped)
