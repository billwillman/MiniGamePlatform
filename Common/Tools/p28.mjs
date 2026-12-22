import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { folder, id, measure, read, write } from './p28-measure.mjs'
import { baselineCheck, evaluate } from './p28-review.mjs'
import { template } from './p28-field.mjs'
import { render } from './p28-report.mjs'
import { checkReport } from '../../Client/Player/tests/integration/p28-report.mjs'

const mode = process.argv[2]
if (!['test', 'review'].includes(mode)) throw Error('Expected test or review')
await mkdir(folder, { recursive: true })
const build = await id()
const path = join(folder, 'report.html')
const output = join(folder, 'review.json')
const run = (args) =>
  execFileSync(process.execPath, args, {
    windowsHide: true,
    stdio: 'inherit',
    env: { ...process.env, P24_PORT: process.env.P24_PORT || '6790' },
  })
async function save(report) {
  await write(output, report)
  await write(path, render(report))
}
if (mode === 'test') {
  const pending = {
    phase: 'P28',
    buildId: build,
    reviewed: new Date().toISOString(),
    local: 'FAIL',
    release: 'HOLD',
    field: [],
    fails: ['验收仍在运行或已中断，需完成本轮检查'],
  }
  await save(pending)
  await write(join(folder, 'measurements.json'), { buildId: build, complete: false })
  run(['--test', 'Server/tests/p28-review.test.mjs'])
  const age = (await read('Server/deploy/p10-policy.json')).local.maxAgeHours
  if (process.argv.includes('--full') || (await baselineCheck(build, age)).fails.length) {
    run(['Common/Tools/p10.mjs', 'test', '--p27', '--p28'])
  } else console.log('Reusing current same-build P28 baseline')
  await measure(build)
}
const report = await evaluate(build, process.env.P28_FIELD_DIR)
if ((await id()) !== build) throw Error('Build changed during review')
await save(report)
if (report.local === 'PASS') {
  console.log('Template', await template(folder, build, report.snapshot))
}
if (mode === 'test') await checkReport(path, folder)
console.log('P28', build.slice(0, 12), report.local, report.release, path)
for (const issue of report.fails) console.error(issue)
if (report.local !== 'PASS') process.exitCode = 1
