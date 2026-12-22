import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
await mkdir('test-results/p39', { recursive: true })
const file = 'test-results/p39/suite.json'
const suite = { start: new Date(), complete: false, steps: [], skipped: [] }
const save = () => writeFile(file, JSON.stringify(suite, null, 2))
await save()
for (const path of ['Server/dist-p39/staging.mjs', 'Client/Player/dist-p39/index.html'])
  assert(existsSync(path), '请先执行 pnpm run build:p39')
async function run(...args) {
  const start = performance.now()
  console.log('Running', ...args)
  execFileSync(process.execPath, args, { stdio: 'inherit' })
  suite.steps.push({ args, seconds: Math.round((performance.now() - start) / 100) / 10 })
  await save()
}
await run('--test', 'Server/tests/p30-quality.test.mjs', 'Server/tests/p34-contracts.mjs')
const compare = process.argv.includes('--compare')
if (compare) assert(existsSync('Server/dist-p27/staging.mjs'), '对照需要保留 P28 的 dist-p27 构建')
await run('Client/Player/tests/integration/p29-perf.mjs', ...(compare ? ['--compare'] : []))
await run('Server/tests/p32-product.mjs')
await run('Server/tests/p37-realtime.mjs')
await run('Server/tests/p39-services.mjs')
await run('Server/tests/p39-load.mjs')
const compact = 'test-results/p30/samples/moonhop.zip'
const packaged = 'Server/dist-p39/samples/moonhop.zip'
const sha = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
if (existsSync(compact) && existsSync(packaged) && (await sha(compact)) === (await sha(packaged))) {
  await run('Server/tests/p30-engine.mjs')
  suite.compactSha256 = await sha(packaged)
} else {
  const reason = 'P30 engine A/B needs a verified compact package. See docs/P30_P31_Engine.md'
  if (process.argv.includes('--require-compact')) throw Error(reason)
  console.warn('SKIP', reason)
  suite.skipped.push(reason)
}
suite.end = new Date()
suite.complete = true
await save()
console.log('P39 local checks complete, skipped', suite.skipped.length)
