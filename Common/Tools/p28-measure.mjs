import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { candidateId } from './p10-build.mjs'
import { drill, isolated } from '../../Server/tests/p28-drill.mjs'
import { mobileSoak } from '../../Client/Player/tests/integration/p28-mobile.mjs'

export const folder = 'test-results/p28'
export const baseline = join(folder, 'baseline')
export const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
export const id = () => candidateId({ p19: true, p20: true, p27: true })
export async function write(path, data) {
  const part = path + '.' + randomUUID() + '.tmp'
  await writeFile(part, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n')
  await rename(part, path)
}
export async function methodId() {
  const hash = createHash('sha256')
  for (const path of [
    'Common/Tools/p28-measure.mjs',
    'Server/tests/p28-drill.mjs',
    'Server/deploy/p28-policy.json',
    'Server/deploy/postgres.mjs',
    'Client/Player/tests/integration/p28-mobile.mjs',
  ])
    hash.update(path).update(await readFile(path))
  return hash.digest('hex')
}
export async function measure(buildId) {
  await mkdir(folder, { recursive: true })
  const plan = (await read('Server/deploy/p28-policy.json')).local
  const evidence = {
    buildId,
    method: await methodId(),
    start: new Date().toISOString(),
    complete: false,
  }
  const path = join(folder, 'measurements.json')
  await write(path, evidence)
  const server = await drill(plan)
  const devices = await isolated(5920, (app) =>
    mobileSoak(app.origins[0], join(folder, 'screens'), plan),
  )
  if ((await id()) !== buildId || (await methodId()) !== evidence.method)
    throw Error('Build or test definition changed during measurement')
  await write(path, { ...evidence, complete: true, end: new Date().toISOString(), server, devices })
}
