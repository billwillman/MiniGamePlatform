import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cluster } from '../deploy/local.mjs'

export async function temporary(port, run, options = {}) {
  const prefix = join(tmpdir(), 'flipplay-p39-')
  const root = await mkdtemp(prefix)
  let app
  try {
    await mkdir(options.p50 ? 'test-results/p50' : 'test-results/p39', { recursive: true })
    app = await cluster({
      port,
      pgPort: port + 10000,
      root,
      p27: true,
      p39: true,
      trials: false,
      ...options,
    })
    return await run(app, root)
  } finally {
    await app?.stop()
    if (root.startsWith(prefix))
      await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 })
  }
}
