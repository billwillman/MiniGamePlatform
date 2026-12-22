import { execFileSync } from 'node:child_process'
import { candidateId } from './p10-build.mjs'
import { verifyRollout } from '../../Server/tests/p10-rollout.mjs'
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cluster } from '../../Server/deploy/local.mjs'
import { capacity } from '../../Server/tests/p10-capacity.mjs'
import { mobile } from '../../Client/Player/tests/integration/p10-mobile.mjs'

const mode = process.argv[2]
if (!['load', 'test', 'mobile', 'review'].includes(mode))
  throw Error('Expected test, load, mobile or review')
const p27 = process.argv.includes('--p27')
const p19 = p27 || process.argv.includes('--p19')
const p20 = p19 || process.argv.includes('--p20')
const p28 = p27 && process.argv.includes('--p28')
const folder = p28
  ? 'test-results/p28/baseline'
  : p27
    ? 'test-results/p27'
    : p19
      ? 'test-results/p19'
      : p20
        ? 'test-results/p20'
        : 'test-results/p10'
await mkdir(folder, { recursive: true })
const write = async (name, value) =>
  writeFile(join(folder, name + '.json'), JSON.stringify(value, null, 2) + '\n')
const buildId = await candidateId({ p19, p20, p27 })
if (mode !== 'review') {
  await verifyRollout()
  const seconds = Number(process.env.P10_SECONDS ?? (mode === 'load' ? 300 : 60))
  if (!Number.isInteger(seconds) || seconds < 10 || seconds > 3600)
    throw Error('P10_SECONDS must be 10..3600')
  const plan = [
    { name: 'warm', parallel: 8, pauseMs: 35, seconds: 5 },
    { name: 'steady', parallel: 24, pauseMs: 35, seconds },
    { name: 'burst', parallel: 48, pauseMs: 12, seconds: 10 },
  ]
  const prefix = p20 ? 'flipplay-p20-review-' : 'flipplay-p10-'
  const rollout = { percent: 0 }
  const launch = async (name, run) => {
    const start = new Date().toISOString()
    await write(name, { buildId, start, complete: false })
    const result = await run()
    await write(name, { buildId, start, end: new Date().toISOString(), complete: true, result })
  }
  if (p20)
    await launch('platform', async () => {
      execFileSync(
        process.execPath,
        ['Server/tests/p18-suite.mjs', p27 ? '--p27' : p19 ? '--p19' : '--p20'],
        {
          windowsHide: true,
          stdio: 'inherit',
          timeout: 250000,
        },
      )
      return { passed: true }
    })
  if (p27) {
    for (const [name, path] of [
      ['community', 'Server/tests/p22-player.mjs'],
      ['sdk', 'Common/Tools/p24-check.mjs'],
      ['multiplayer', 'Server/tests/p25-multiplayer.mjs'],
    ]) {
      await launch(name, async () => {
        execFileSync(process.execPath, [path], { windowsHide: true, stdio: 'inherit', timeout: 250000 })
        if (name === 'sdk')
          execFileSync(process.execPath, ['Common/Tools/p24-controls.mjs'], {
            windowsHide: true,
            stdio: 'inherit',
            timeout: 60000,
          })
        if (name === 'sdk')
          return {
            passed: true,
            ...JSON.parse(await readFile(join('test-results/p27', 'p24.json'), 'utf8')),
          }
        return { passed: true }
      })
    }
  }
  if (p19)
    await launch('rooms', async () => {
      const { testRooms } = await import('../../Server/tests/p19-rooms.mjs')
      return testRooms(true, p27)
    })
  const root = await mkdtemp(join(tmpdir(), prefix))
  const app = await cluster({
    root,
    p20,
    p19,
    p27,
    port: p27 ? 5740 : p19 ? 5550 : p20 ? 5520 : 5320,
    pgPort: p27 ? 15740 : p19 ? 15525 : p20 ? 15522 : 55601,
    rollout,
    overrides: { P9_POOL: '8', P9_MAX_ACTIVE: '128', P9_MAIL_PER_MINUTE: '20' },
  })
  try {
    if (mode !== 'mobile') await launch('capacity', () => capacity(app, root, rollout, plan))
    if (mode !== 'load') await launch('mobile', () => mobile(app.origins[0], folder))
  } finally {
    await app.stop()
    if (root.startsWith(join(tmpdir(), prefix)))
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}
if (mode === 'review' || mode === 'test') {
  const { review } = await import('./p10-review.mjs')
  const verdict = await review(
    folder,
    buildId,
    p28
      ? null
      : p27
        ? process.env.P27_FIELD_DIR || null
        : p19
          ? process.env.P19_FIELD_DIR || null
          : p20
            ? process.env.P20_FIELD_DIR || null
            : process.env.P10_FIELD_DIR,
    p20,
    p19,
    p27,
  )
  await write('review', verdict)
  const { renderReport } = await import('./p10-report.mjs')
  await renderReport(folder, verdict)
  console.log('Report', join(folder, 'report.html'))
  console.log('Local:', verdict.local, 'Release:', verdict.release)
  if (verdict.local !== 'PASS') process.exitCode = 1
}
