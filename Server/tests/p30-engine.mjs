import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { unzipSync, zipSync } from 'fflate'
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'
import { cluster } from '../deploy/local.mjs'
import { firstScreenQuality } from '../src/modules/publishing/trial-quality.mjs'

const root = await mkdtemp(join(tmpdir(), 'flipplay-p30-'))
const orbit = process.argv.includes('--p40')
const port = Number(process.env.P30_PORT ?? (orbit ? 6530 : 6130))
const p39 = !process.argv.includes('--baseline')
const out = resolve(orbit ? 'test-results/p40' : 'test-results/p30', p39 ? 'checks' : 'baseline')
const evidence = []
let app
try {
  await mkdir(out, { recursive: true })
  app = await cluster({
    root,
    port,
    pgPort: port + 10000,
    p27: true,
    p39,
    p50: orbit,
    constrained: true,
  })
  const [player, admin, cdn, creator] = app.origins
  const send = async (site, path, headers, data, status = 200) => {
    const zip = Buffer.isBuffer(data)
    const response = await fetch(site + path, {
      headers: {
        ...headers,
        origin: site,
        'content-type': zip ? 'application/zip' : 'application/json',
      },
      method: data ? 'POST' : 'GET',
      body: zip ? data : JSON.stringify(data),
      signal: AbortSignal.timeout(30000),
    })
    const result = await response.json()
    assert.equal(response.status, status, path + ' ' + (result.error ?? ''))
    return { result, cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  const auth = { authorization: 'Bearer ' + (await readFile(join(root, 'operator.key'), 'utf8')).trim() }
  const account = '/api/v1/player'
  async function login(site) {
    const { result: code } = await send(site, account + '/code', {}, { email: 'moon@example.test' })
    const { result: user, cookie } = await send(
      site,
      account + '/login',
      {},
      {
        id: code.id,
        code: await readFile(join(root, 'mail', code.file), 'utf8'),
      },
    )
    return { cookie, 'x-player': user.player.id }
  }
  const applicant = await login(player)
  await send(player, account + '/creator/apply', applicant, { reason: '引擎首屏试跑' })
  const ops = '/api/v1/admin/operations/creators'
  const row = (await send(admin, ops, auth)).result.items.find((x) => x.id === applicant['x-player'])
  await send(admin, ops + '/' + row.id, auth, { status: 'active', revision: row.revision })
  const owner = await login(creator)

  async function check(name, path) {
    const archive = await readFile(path)
    const files = unzipSync(archive)
    const { id } = JSON.parse(Buffer.from(files['game.json']))
    const { result: version } = await send(creator, '/api/v1/creator/uploads', owner, archive)
    const { snapshot } = version
    const game = '/api/v1/creator/games/' + id
    const deadline = Date.now() + 65000
    let trial
    do {
      await wait(500)
      trial = (await send(creator, game + '/' + snapshot + '/checks', owner)).result
    } while (Date.now() < deadline && ['running', 'queued'].includes(trial.state))
    assert.ok(trial.image)
    await writeFile(join(out, name + '.jpg'), Buffer.from(trial.image, 'base64'))
    const { report, generation } = trial.history[0]
    assert.equal(generation, trial.generation)
    const item = {
      name,
      snapshot,
      zip: archive.length,
      sha256: createHash('sha256').update(archive).digest('hex'),
      ...report,
    }
    evidence.push(item)
    await writeFile(join(out, 'trials.json'), JSON.stringify(evidence, null, 2))
    console.log(
      name,
      trial.state,
      report.bytes,
      report.readyMs,
      report.interactiveMs,
      report.constrained,
    )
    assert.equal(trial.state, 'pass', JSON.stringify(report.errors))
    assert.equal(report.resumed, true)
    assert.equal(report.quality, firstScreenQuality(report.bytes))
    assert.equal(
      report.bytes,
      report.files.filter((x) => x.first).reduce((n, x) => n + x.bytes, 0),
    )
    assert.ok(report.constrained.profile.cpuSlowdown > 1)
    assert.ok(report.constrained.profile.downloadKbps > 0)
    if (name === 'standard' && !orbit) assert.equal(report.quality, 'over')
    if (name === 'compact') assert.ok(report.bytes < evidence[0].bytes)
    let revision = version.revision
    const decide = async (action, status = 200) => {
      const ops = action === 'approve'
      const { result } = await send(
        ops ? admin : creator,
        (ops ? '/api/v1/admin/review/' + id : game) + '/decision',
        ops ? auth : owner,
        { action, revision, snapshot },
        status,
      )
      if (status === 200) revision = result.revision
      return result
    }
    await decide('community')
    assert.equal((await send(player, '/api/v1/channels/community/' + id, {})).result.snapshot, snapshot)
    if (p39 && report.quality === 'over') {
      assert.match((await decide('submit', 409)).error, /4 MiB/)
      item.recommended = false
    } else {
      await decide('submit')
      await decide('approve')
      item.recommended = true
    }
    if (name === 'compact') {
      const runtime = Object.keys(files).filter((f) => f.startsWith('runtime-'))
      assert.ok(runtime.length)
      const binary = new Map(
        runtime.map((file) => [file, new Uint8Array(brotliDecompressSync(files[file]))]),
      )
      assert.equal(
        report.files.filter((f) => runtime.includes(f.path)).reduce((n, f) => n + f.bytes, 0),
        runtime.reduce((n, file) => n + files[file].length, 0),
      )
      item.wasm = [...binary.values()].reduce((n, f) => n + f.length, 0)
      assert.ok(report.bytes <= 4 * 1024 ** 2)
      const endpoint = (channel, file) => cdn + '/' + channel + '/' + id + '/' + snapshot + '/' + file
      const requests = Array.from({ length: 12 }, async (_, i) => {
        const file = runtime[i % runtime.length]
        assert.ok(files[file].length <= 1024 ** 2)
        const response = await fetch(endpoint('community', file))
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('content-encoding'), 'br')
        assert.deepEqual(new Uint8Array(await response.arrayBuffer()), binary.get(file))
        return response.headers.get('x-flipplay-cache')
      })
      item.cold = await Promise.all(requests)
      const channel = item.recommended ? 'games' : 'community'
      const warm = await fetch(endpoint(channel, runtime[0]))
      await warm.arrayBuffer()
      const repeat = await fetch(endpoint(channel, runtime[0]), {
        headers: { 'If-None-Match': warm.headers.get('etag') },
      })
      assert.equal(repeat.status, 304)
      item.revalidate = repeat.status
      const hits = await Promise.all(
        Array.from({ length: 12 }, async () => {
          const res = await fetch(endpoint(channel, runtime[0]))
          await res.arrayBuffer()
          return res.headers.get('x-flipplay-cache')
        }),
      )
      assert.ok(hits.includes('hit'))
      item.warm = hits
      if (orbit) {
        const { coldStarts } = await import('./p40-engine.mjs')
        await coldStarts(
          app.origins,
          endpoint('community', ''),
          JSON.parse(Buffer.from(files['game.json'])),
          out,
          item,
        )
      }
      await decide('withdraw')
      const withdrawn = await fetch(endpoint('community', runtime[0]), {
        headers: { 'If-None-Match': warm.headers.get('etag') },
      })
      assert.equal(withdrawn.status, 404)
      item.withdrawn = withdrawn.status
    }
    await writeFile(join(out, 'trials.json'), JSON.stringify(evidence, null, 2))
  }
  if (p39) {
    const sample = unzipSync(await readFile('Server/dist-p39/samples/skyline.zip'))
    const huge = brotliCompressSync(Buffer.alloc(8 * 1024 ** 2 + 1), {
      params: { [constants.BROTLI_PARAM_QUALITY]: 1 },
    })
    for (const bad of [Buffer.from('invalid'), huge]) {
      const invalid = Buffer.from(zipSync({ ...sample, 'invalid.wasmbr': bad }))
      await send(creator, '/api/v1/creator/uploads', owner, invalid, 422)
      if (orbit)
        for (const ext of ['jsbr', 'databr']) {
          const broken = Buffer.from(zipSync({ ...sample, ['invalid.' + ext]: bad }))
          await send(creator, '/api/v1/creator/uploads', owner, broken, 422)
        }
    }
    const block = brotliCompressSync(Buffer.alloc(8 * 1024 ** 2), {
      params: { [constants.BROTLI_PARAM_QUALITY]: 1 },
    })
    const expanded = Buffer.from(
      zipSync({
        ...sample,
        ...Object.fromEntries(Array.from({ length: 4 }, (_, i) => ['part-' + i + '.wasmbr', block])),
      }),
    )
    await send(creator, '/api/v1/creator/uploads', owner, expanded, 413)
  }
  const control = orbit ? 'Server/dist-p39/samples/moonhop.zip' : 'Server/dist-p27/samples/moonhop.zip'
  await check('standard', existsSync(control) ? control : 'test-results/p27/samples/moonhop.zip')
  if (p39 && !process.argv.includes('--standard-only')) {
    await check(
      'compact',
      orbit ? 'test-results/p40/samples/moonhop.zip' : 'test-results/p30/samples/moonhop.zip',
    )
    if (!orbit) await check('skyline', 'test-results/p30/samples/skyline.zip')
    const { sha256 } = evidence.find((row) => row.name === 'compact')
    await writeFile(join(out, 'verified.json'), JSON.stringify({ sha256 }))
  }
} finally {
  await app?.stop()
  if (root.startsWith(join(tmpdir(), 'flipplay-p30-')))
    await rm(root, { recursive: true, force: true, maxRetries: 4 })
}
