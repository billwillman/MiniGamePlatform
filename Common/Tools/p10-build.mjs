import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

// Final review and the baseline suites must identify exactly the same candidate.
export async function candidateId({ p19 = false, p20 = false, p27 = false } = {}) {
  const dist = p27 ? 'dist-p27' : p19 ? 'dist-p19' : 'dist-p20'
  const build = createHash('sha256')
  const extra = []
  if (p20) {
    for (const dir of [
      'Client/Player/' + dist,
      'Admin/' + dist,
      'Client/Creator/' + dist,
      'Server/' + dist,
      'Common/GameSdk/dist',
    ]) {
      for (const file of await readdir(dir, { recursive: true, withFileTypes: true })) {
        if (file.isFile()) extra.push(join(file.parentPath, file.name).replaceAll('\\', '/'))
      }
    }
    if (p27)
      extra.push(
        'Common/Tools/p10-build.mjs',
        'Common/Tools/p24-controls.mjs',
        'Server/deploy/trials.mjs',
        'Server/deploy/local.mjs',
        'Server/tests/p27-studio.mjs',
        'Server/tests/p22-player.mjs',
        'Common/Tools/p24-check.mjs',
        'Server/tests/p25-multiplayer.mjs',
      )
    if (p19) extra.push('Server/tests/p19-rooms.mjs', 'Client/Player/tests/integration/p19-mobile.mjs')
    extra.push(
      'Common/Tools/p10.mjs',
      'Common/Tools/p10-review.mjs',
      'Server/deploy/p10-policy.json',
      'Server/deploy/local.mjs',
      'Server/tests/p20-wishes.mjs',
      'Server/tests/p18-suite.mjs',
      'Server/tests/p18-views.mjs',
      'Server/tests/p16-browser.mjs',
      'Server/tests/p16-sdk.mjs',
      'Server/tests/p14-community.mjs',
      'Server/tests/p12-channels.mjs',
      'Server/tests/p18-capacity.mjs',
      'Server/tests/p10-capacity.mjs',
      'Client/Player/tests/integration/p10-mobile.mjs',
    )
  }
  for (const path of p20
    ? [
        ...extra.sort(),
        'Server/deploy/gateway.mjs',
        'Server/deploy/rollout.mjs',
        'Server/deploy/edge.mjs',
      ]
    : [
        'Server/dist/staging.mjs',
        'Client/Player/dist/index.html',
        'Admin/dist/index.html',
        'Server/deploy/gateway.mjs',
        'Server/deploy/rollout.mjs',
        'Server/deploy/edge.mjs',
        'Server/dist/samples/webgl.zip',
      ])
    build.update(await readFile(path))
  return build.digest('hex')
}
