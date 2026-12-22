import { createRequire } from 'node:module'
import { cover } from './p21-cover.mjs'
import { build } from 'vite'
import { readdir } from 'node:fs/promises'
import { zipSync } from 'fflate'
import { dirname } from 'node:path'
import { mkdir, copyFile, writeFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
const dir = resolve('test-results/p27/cocos')
const cli = process.env.COCOS_CREATOR || 'C:/ProgramData/cocos/editors/Creator/3.8.8/CocosCreator.exe'
await mkdir(resolve(dir, 'assets'), { recursive: true })
for (const file of [
  'package.json',
  'assets/Pulse.scene',
  'assets/Pulse.scene.meta',
  'assets/Pulse.js',
]) {
  await copyFile(resolve('Client/Samples/pulse', file), resolve(dir, file.replace(/\.js$/, '.ts')))
}
if (!process.argv.includes('--package-only')) {
  const processBuild = spawn(
    cli,
    [
      '--project',
      dir,
      '--build',
      'platform=web-mobile;startScene=c46fbc9d-56e0-4f4b-835b-f74ec81f21ca;buildPath=project://build',
    ],
    { windowsHide: true, timeout: 145000 },
  )
  let log = ''
  for (const stream of [processBuild.stdout, processBuild.stderr])
    stream.on('data', (chunk) => (log += chunk))
  const [code] = await once(processBuild, 'exit')
  await writeFile(resolve(dir, 'export.log'), log)
  console.log('Cocos exit', code, log.slice(-260))
  if (code !== 36 && code !== 0) throw Error('Cocos export failed. See ' + dir + '/export.log')
}
await mkdir('test-results/p27/samples', { recursive: true })
const engine = resolve(dirname(cli), 'resources/resources/3d/engine')
const output = resolve(dir, 'jit-free')
if (!process.argv.includes('--reuse-engine')) {
  const { buildEngine } = createRequire(import.meta.url)(resolve(engine, 'node_modules/@cocos/ccbuild'))
  await buildEngine({
    engine,
    out: output,
    platform: 'HTML5',
    moduleFormat: 'system',
    compress: true,
    split: false,
    nativeCodeBundleMode: 'both',
    assetURLFormat: 'runtime-resolved',
    targets: { chrome: '85', safari: '14', firefox: '80' },
    features: [
      'physics-2d-box2d',
      'physics-ammo',
      '2d',
      '3d',
      'affine-transform',
      'animation',
      'audio',
      'base',
      'custom-pipeline',
      'gfx-webgl',
      'graphics',
      'mask',
      'primitive',
      'profiler',
      'tween',
      'ui',
      'gfx-webgl2',
      'custom-pipeline-builtin-scripts',
    ],
    loose: true,
    mode: 'BUILD',
    flags: { DEBUG: false, SUPPORT_JIT: false, WEBGPU: false },
    inlineEnum: true,
  })
}
const web = resolve(dir, 'build/web-mobile')
const files = {}
for (const name of await readdir(web, { recursive: true, withFileTypes: true })) {
  if (!name.isFile()) continue
  const path = resolve(name.parentPath, name.name)
  if (path.includes('cocos-js') || name.name === 'polyfills.bundle.js') continue
  files[path.slice(web.length + 1).replaceAll('\\', '/')] = await readFile(path)
}
for (const name of await readdir(output, { recursive: true, withFileTypes: true })) {
  if (name.isFile()) {
    const path = resolve(name.parentPath, name.name)
    files['cocos-js/' + path.slice(output.length + 1).replaceAll('\\', '/')] = await readFile(path)
  }
}
const settings = JSON.parse(files['src/settings.json'])
const splash = settings.splashScreen.logo
if (splash.base64?.startsWith('data:image/png;base64,')) {
  files['splash.png'] = Buffer.from(splash.base64.split(',')[1], 'base64')
  splash.base64 = './splash.png'
  files['src/settings.json'] = Buffer.from(JSON.stringify(settings))
}
const built = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    target: 'es2022',
    lib: { entry: 'Client/Samples/pulse/boot.js', name: 'Bridge', formats: ['iife'] },
  },
})
files['boot.js'] = Buffer.from(
  (Array.isArray(built) ? built[0] : built).output.find((o) => o.type === 'chunk').code,
)
files['index.html'] = Buffer.from(
  files['index.html']
    .toString()
    .replace(/<script src="src\/polyfills\.bundle\.js"[^>]*>\s*<\/script>/, '')
    .replace('oncontextmenu="event.preventDefault()"', '')
    .replace(/<script>\s*System\.import[\s\S]*?<\/script>/, '<script src="boot.js"></script>'),
)
files['game.json'] = await readFile('Client/Samples/pulse/game.json')
files['cover.png'] = cover('pulse')
files['licenses.json'] = Buffer.from(
  JSON.stringify({
    cocos: await readFile(resolve(dirname(cli), 'resources/resources/3d/engine/LICENSE.md'), 'utf8'),
  }),
)
const zip = zipSync(files, { mtime: new Date('2022-01-01T00:00:00Z') })
await writeFile('test-results/p27/samples/pulse.zip', zip)
console.log('pulse.zip', zip.length, 'bytes')
