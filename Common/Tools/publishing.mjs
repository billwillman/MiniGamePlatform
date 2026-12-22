import { createHash } from 'node:crypto'
import { build } from 'vite'
import { configureBuild } from '../../Server/deploy/environment.mjs'
import { zipSync } from 'fflate'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile, mkdir, readdir, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const mode = process.argv[2]
if (!['admin', 'build', 'run'].includes(mode)) throw Error('Use admin, build or run')
process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const p50 = process.argv.includes('--p50')
const p39 = p50 || process.argv.includes('--p39')
process.env.VITE_P50 = p50 ? '1' : '0'
process.env.VITE_P39 = p39 ? '1' : '0'
const p27 = p39 || process.argv.includes('--p27')
const p19 = p27 || process.argv.includes('--p19')
process.env.VITE_NEXT = p27 ? '1' : '0'
process.env.VITE_MULTIPLAYER = p19 ? '1' : '0'
const p20 = p19 || process.argv.includes('--p20')
const next = p20 || process.argv.includes('--p18')
process.env.VITE_PHASE = p20 ? 'p20' : next ? 'p18' : ''
const outDir = p50
  ? 'dist-p50'
  : p39
    ? 'dist-p39'
    : p27
      ? 'dist-p27'
      : p19
        ? 'dist-p19'
        : next
          ? 'dist-' + process.env.VITE_PHASE
          : 'dist'
const output = 'Server/' + outDir + '/'
const staging = process.argv.includes('--p9')
const publicOrigins = staging ? configureBuild(process.env, p50) : ['', '']
process.env.VITE_IP_STAGING = p50 && process.env.APP_ENV === 'staging' ? '1' : '0'
const options = { configFile: false, logLevel: 'warn' }
for (const root of next ? ['Admin', 'Client/Creator'] : ['Admin'])
  await build({
    ...options,
    root,
    build: {
      target: 'es2022',
      outDir,
      ...(p27 && root === 'Client/Creator'
        ? {
            rollupOptions: {
              input: { index: 'Client/Creator/index.html', trial: 'Client/Creator/trial.html' },
            },
          }
        : {}),
    },
  })
if (mode !== 'admin') {
  execFileSync(process.execPath, ['Common/Tools/workspace.mjs', 'build'], { stdio: 'inherit' })
  // Publish just the invitation viewer on the player origin, without the studio dashboard.
  if (p50)
    await build({
      ...options,
      root: 'Client/Creator/invite',
      base: './',
      build: { target: 'es2022', outDir: '../../Player/' + outDir + '/playtest', emptyOutDir: true },
    })
  await build({
    ...options,
    root: 'Server',
    build: {
      outDir,
      ssr: 'src/entries/local.ts',
      target: 'node20',
      rollupOptions: { output: { entryFileNames: 'local.mjs' } },
    },
    ssr: {
      noExternal: ['@mini/contracts'],
      external: ['@electric-sql/pglite', 'drizzle-orm', 'yauzl', 'hono', '@hono/node-server'],
    },
  })
  if (staging) {
    await writeFile(output + 'origins.json', JSON.stringify(publicOrigins))
    await build({
      ...options,
      root: 'Server',
      build: {
        outDir,
        ssr: 'src/entries/staging.ts',
        emptyOutDir: false,
        target: 'node20',
        rollupOptions: { output: { entryFileNames: 'staging.mjs' } },
      },
      ssr: {
        noExternal: ['@mini/contracts'],
        external: ['pg', 'aws4fetch', 'drizzle-orm', 'yauzl', 'hono', '@hono/node-server'],
      },
    })
    if (p50)
      await build({
        ...options,
        root: 'Server',
        build: {
          outDir,
          ssr: 'src/entries/optimizer.ts',
          emptyOutDir: false,
          target: 'node20',
          rollupOptions: { output: { entryFileNames: 'optimizer.mjs' } },
        },
        ssr: { noExternal: ['@mini/contracts'], external: ['aws4fetch', 'yauzl'] },
      })
    await copyFile('Server/db/migrations/0008-staging.sql', output + '0008-staging.sql')
    if (process.env.VITE_IP_STAGING === '1')
      await copyFile('Server/db/staging/0027-test-passwords.sql', output + '0027-test-passwords.sql')
  }
  if (next) {
    for (const file of [
      '0009-accounts.sql',
      '0010-channels.sql',
      '0011-social.sql',
      '0012-platform.sql',
      '0013-preferences.sql',
      ...(p20 ? ['0014-wishes.sql'] : []),
      ...(p19 ? ['0015-rooms.sql'] : []),
      ...(p27 ? ['0016-sdk.sql', '0017-player.sql', '0018-multiplayer.sql', '0019-studio.sql'] : []),
      ...(p39 ? ['0020-product.sql', '0021-realtime.sql', '0022-local-services.sql'] : []),
      ...(p50
        ? ['0023-identity.sql', '0024-creator.sql', '0025-games.sql', '0026-optimization.sql']
        : []),
    ])
      await copyFile('Server/db/migrations/' + file, output + file)
    await build({
      ...options,
      root: 'Common/GameSdk',
      build: {
        target: 'es2022',
        lib: {
          entry: 'src/engine.ts',
          name: 'FlipPlay',
          formats: ['iife'],
          fileName: () => 'flipplay.js',
          cssFileName: 'flipplay',
        },
      },
    })
    if (p50) await copyFile('Common/GameSdk/dist/flipplay.js', output + 'flipplay.js')
    const { offlineBundle } = await import('./offline.mjs')
    await offlineBundle(JSON.parse(await readFile('Client/Player/public/catalog.json', 'utf8')), outDir)
  }
  const samples = output + 'samples'
  await mkdir(samples, { recursive: true })
  await copyFile('Server/db/migrations/0001-publishing.sql', output + '0001-publishing.sql')
  await copyFile('Server/db/migrations/0002-player.sql', output + '0002-player.sql')
  await copyFile('Server/db/migrations/0003-traffic.sql', output + '0003-traffic.sql')
  await copyFile('Server/db/migrations/0004-directory.sql', output + '0004-directory.sql')
  await copyFile('Server/db/migrations/0005-recent.sql', output + '0005-recent.sql')
  await copyFile('Server/db/migrations/0006-challenge.sql', output + '0006-challenge.sql')
  await copyFile('Server/db/migrations/0007-career.sql', output + '0007-career.sql')
  const ids = JSON.parse(await readFile('Client/Player/public/catalog.json', 'utf8'))
  await writeFile(join(samples, 'ids.json'), JSON.stringify(ids))
  for (const id of ids) {
    const folder = join('Client/Samples', id, 'dist')
    const files = {}
    for (const name of await readdir(folder, { recursive: true, withFileTypes: true })) {
      if (!name.isFile()) continue
      const file = join(name.parentPath, name.name)
      files[file.slice(folder.length + 1).replaceAll('\\', '/')] = new Uint8Array(await readFile(file))
    }
    await writeFile(join(samples, id + '.zip'), zipSync(files))
    if (id === 'canvas-2d') {
      const manifest = JSON.parse(Buffer.from(files['game.json']).toString())
      // Give the first local creator a pair of uploadable packages without claiming a seeded ID.
      const example = async (version) => {
        if (!next) return
        const copy = { ...manifest, id: 'studio-flight', title: '飞行练习 · ' + version }
        await writeFile(
          join(samples, 'studio-flight-v' + version + '.zip'),
          zipSync({ ...files, 'game.json': Buffer.from(JSON.stringify(copy)) }),
        )
      }
      await example(1)
      manifest.title += ' · 暮色'
      manifest.accent = '#cf99ff'
      files['game.json'] = Buffer.from(JSON.stringify(manifest))
      files['index.html'] = Buffer.from(
        Buffer.from(files['index.html']).toString().replaceAll('落日飞行', manifest.title),
      )
      for (const file in files)
        if (file.endsWith('.css'))
          files[file] = Buffer.concat([files[file], Buffer.from('canvas{filter:hue-rotate(-35deg)}')])
      await example(2)
      await writeFile(join(samples, id + '-v2.zip'), zipSync(files))
    }
  }
  const previousGodot = !p50 || process.env.P50_PREVIOUS_GODOT === '1'
  const local = !publicOrigins[0]
  let localPulse = false
  if (p27) {
    for (const tool of ['p25-samples', 'p21-sample'])
      execFileSync(process.execPath, ['Common/Tools/' + tool + '.mjs'], { stdio: 'inherit' })
    await copyFile('test-results/p27/samples/skyline.zip', join(samples, 'skyline.zip'))
    if (p39) execFileSync(process.execPath, ['Common/Tools/p37-build.mjs', outDir], { stdio: 'inherit' })
    const prepared = await readdir('test-results/p27/samples')
    if (previousGodot && prepared.includes('moonhop.zip'))
      await copyFile('test-results/p27/samples/moonhop.zip', join(samples, 'moonhop.zip'))
    localPulse = (!p50 || local) && prepared.includes('pulse.zip')
    if (localPulse) await copyFile('test-results/p27/samples/pulse.zip', join(samples, 'pulse.zip'))
  }
  if (p39 && previousGodot && process.env.P39_STANDARD_GODOT !== '1') {
    const proof = await readFile('test-results/p30/checks/verified.json', 'utf8').catch(() => null)
    const packed = proof && (await readFile('test-results/p30/samples/moonhop.zip').catch(() => null))
    if (packed && createHash('sha256').update(packed).digest('hex') === JSON.parse(proof).sha256) {
      await writeFile(join(samples, 'moonhop.zip'), packed)
      console.log('P39 Moonhop verified compact build')
    } else
      console.warn('P39 compact Godot package not verified. Retaining standard sample if available.')
  }
  if (p50) {
    const release = 'Client/Samples/releases'
    const hashes = JSON.parse(await readFile(join(release, 'sha256.json'), 'utf8'))
    // Clean builds always have both demos. Deployments never consume a developer's test exports.
    for (const name of previousGodot ? ['pulse.zip'] : ['pulse.zip', 'moonhop.zip']) {
      const bytes = await readFile(join(release, name))
      if (createHash('sha256').update(bytes).digest('hex') !== hashes[name])
        throw Error('Showcase archive checksum mismatch: ' + name)
      if (localPulse && name === 'pulse.zip') continue
      await writeFile(join(samples, name), bytes)
      console.log('P50 verified showcase archive', name)
    }
    if (local && !previousGodot) {
      const proof = await readFile('test-results/p40/checks/verified.json', 'utf8').catch(() => null)
      const bytes = proof && (await readFile('test-results/p40/samples/moonhop.zip').catch(() => null))
      if (bytes && createHash('sha256').update(bytes).digest('hex') === JSON.parse(proof).sha256) {
        await writeFile(join(samples, 'moonhop.zip'), bytes)
        console.log('P50 verified local Moonhop selected')
      }
    }
  }
  if (mode === 'run') await import('../../Server/dist/local.mjs')
}
