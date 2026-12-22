// Export a throwaway WebGL project from the in-repo sample. Never open a user's Unity project.
import { existsSync } from 'node:fs'
import { readdir, readFile, mkdir, mkdtemp, copyFile, writeFile } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { brotliCompressSync, constants } from 'node:zlib'
import { build } from 'vite'
import { zipSync } from 'fflate'
import { cover } from './p21-cover.mjs'

const candidates = [
  process.env.P50_EDITOR,
  'E:/Program Files/Unity/Hub/Editor/2022.3.62f3c1/Editor/Unity.exe',
  'E:/Tuanjie/2022.3.62t13/Editor/Tuanjie.exe',
  'F:/Program Files/Tuanjie 2022.3.62t11/Editor/Tuanjie.exe',
].filter(Boolean)
const available = candidates.filter(
  (p) =>
    existsSync(p) && existsSync(resolve(dirname(p), 'Data/PlaybackEngines/WebGLSupport/BuildTools')),
)
const editor = process.env.P50_EDITOR || available[0]
console.log('WebGL editors:', available)
if (!available.includes(editor))
  throw Error('Set P50_EDITOR to a licensed editor with WebGL Build Support')
if (process.argv.includes('--preflight')) process.exit(0)
const source = resolve('Client/Samples/engines/unity')
const dir = resolve('test-results/p50/unity')
await mkdir(dir, { recursive: true })
const reuse = process.argv.includes('--package-only')
const project = reuse
  ? (await readFile(join(dir, 'last.txt'), 'utf8')).trim()
  : await mkdtemp(join(dir, 'star-'))
if (!reuse) {
  for (const name of ['Assets/Plugins/WebGL', 'Assets/Editor', 'Packages', 'ProjectSettings'])
    await mkdir(join(project, name), { recursive: true })
  for (const [src, dest] of [
    ['FlipPlay.cs', 'FlipPlay.cs'],
    ['FlipPlay.jslib', 'Plugins/WebGL/FlipPlay.jslib'],
    ['probe/PulseStar.cs', 'PulseStar.cs'],
    ['probe/Editor/LocalBuild.cs', 'Editor/LocalBuild.cs'],
  ]) {
    await copyFile(join(source, src), join(project, 'Assets', dest))
  }
  await writeFile(
    join(project, 'Packages/manifest.json'),
    JSON.stringify({
      dependencies: { 'com.unity.modules.audio': '1.0.0', 'com.unity.modules.jsonserialize': '1.0.0' },
    }),
  )
  const version = process.env.P50_EDITOR_VERSION ?? editor.match(/2022\.3\.\d+[ft]\d+(?:c\d+)?/)?.[0]
  if (version)
    await writeFile(
      join(project, 'ProjectSettings/ProjectVersion.txt'),
      'm_EditorVersion: ' + version + '\n',
    )
  const log = join(project, 'export.log')
  console.log('Isolated build', log)
  const child = spawn(
    editor,
    [
      '-batchmode',
      '-nographics',
      '-quit',
      '-projectPath',
      project,
      '-buildTarget',
      'WebGL',
      '-job-worker-count',
      '4',
      '-executeMethod',
      'LocalBuild.Export',
      '-logFile',
      log,
    ],
    { windowsHide: true, stdio: 'ignore', timeout: 600000 },
  )
  const [code] = await once(child, 'exit')
  if (code !== 0) throw Error('Unity export failed. Inspect ' + log)
  await writeFile(join(dir, 'last.txt'), project)
}
const folder = join(project, 'Star/Build')
console.log('Exported', await readdir(folder))
const data = await readFile(join(folder, 'Star.data'))
const framework = await readFile(join(folder, 'Star.framework.js'))
const wasm = await readFile(join(folder, 'Star.wasm'))
const loader = await readFile(join(folder, 'Star.loader.js'))
const pack = (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 10 } })
const size = 4 * 1024 * 1024
const count = Math.ceil(wasm.length / size)
for (const br of [false, true]) {
  const built = await build({
    configFile: false,
    logLevel: 'error',
    define: { __PARTS__: String(count), __LENGTH__: String(wasm.length), __BR__: String(br) },
    build: {
      write: false,
      target: 'es2022',
      lib: { entry: join(source, 'probe/boot.js'), name: 'StarProbe', formats: ['iife'] },
    },
  })
  const boot = (Array.isArray(built) ? built[0] : built).output.find((o) => o.type === 'chunk')
  const game = JSON.parse(await readFile(join(source, 'probe/game.json'), 'utf8'))
  if (!br) game.id = 'star-unpacked'
  const files = {
    'game.json': Buffer.from(JSON.stringify(game)),
    'index.html': Buffer.from(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Star Ring</title><link rel="stylesheet" href="star.css"><body><canvas id="unity-canvas"></canvas><script src="loader.js"></script><script src="boot.js"></script>',
    ),
    'star.css': Buffer.from(
      'body,html,canvas{display:block;width:100%;height:100%;margin:0;background:#070a20;overflow:hidden}',
    ),
    'loader.js': loader,
    'boot.js': Buffer.from(boot.code),
    'cover.png': cover('moonhop'),
    [br ? 'star.databr' : 'star.data']: br ? pack(data) : data,
    [br ? 'star.framework.jsbr' : 'star.framework.js']: br ? pack(framework) : framework,
  }
  for (let i = 0; i < count; i++) {
    const block = wasm.subarray(i * size, (i + 1) * size)
    files['part-' + i + (br ? '.wasmbr' : '.bin')] = br ? pack(block) : block
  }
  const bytes = zipSync(files, { level: br ? 1 : 5, mtime: new Date('2022-01-01T00:00:00Z') })
  await writeFile(join(dir, game.id + '.zip'), bytes)
  console.log(
    game.id,
    'zip bytes',
    bytes.length,
    'unpacked bytes',
    Object.values(files).reduce((n, b) => n + b.length, 0),
  )
}
