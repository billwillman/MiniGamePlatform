import { test as base, expect } from '@playwright/test'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { unzipSync, zipSync } from 'fflate'

export { expect }
export const player = 'http://127.0.0.1:5230'
export const admin = 'http://127.0.0.1:5231'
export const cdn = 'http://127.0.0.1:5232'
export async function mailCode(keyFile: string, name: string) {
  if (!/^[0-9a-f-]{36}\.txt$/.test(name)) throw Error('Invalid local message')
  return readFile(join(keyFile, '..', 'mail', name), 'utf8')
}
export async function fixture(id: string, n = 1) {
  const archive = await readFile('Server/dist/samples/canvas-2d' + (n === 1 ? '' : '-v2') + '.zip')
  const files = unzipSync(archive)
  const manifest = JSON.parse(Buffer.from(files['game.json']).toString())
  files['game.json'] = Buffer.from(JSON.stringify({ ...manifest, id, title: id + ' v' + n }))
  return Buffer.from(zipSync(files))
}
async function start(dir: string, mode: string) {
  const child = fork('Server/tests/local.mjs', mode === 'p1' ? [] : ['--' + mode], {
    env: { ...process.env, [mode.toUpperCase() + '_DATA']: dir, [mode.toUpperCase() + '_PORT']: '5230' },
  })
  await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(() => {
      throw Error('Test service failed to start')
    }),
  ])
  const stopped = once(child, 'exit')
  let stopping = false
  return async () => {
    if (!stopping && child.connected) child.send('stop')
    stopping = true
    const [code] = await stopped
    if (code !== 0) throw Error('Local test server exited with ' + code)
  }
}
type Site = { keyFile: string; restart: () => Promise<void> }
export const test = base.extend<{}, { site: Site }>({
  site: [
    async ({}, use, info) => {
      const mode = info.project.name || 'p1'
      const dir = await mkdtemp(join(tmpdir(), 'flipplay-' + mode + '-'))
      let stop = await start(dir, mode)
      try {
        await use({
          keyFile: join(dir, 'operator.key'),
          restart: async () => {
            await stop()
            stop = await start(dir, mode)
          },
        })
      } finally {
        await stop()
      }
    },
    { scope: 'worker' },
  ],
})
