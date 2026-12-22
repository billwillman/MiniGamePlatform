import { cover } from './p21-cover.mjs'
import { build } from 'vite'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { zipSync } from 'fflate'
import { brotliCompress, gzipSync } from 'node:zlib'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const orbit = process.argv.includes('--p40')
const compact = orbit || process.argv.includes('--p30')
const output = orbit ? 'test-results/p40/' : 'test-results/p30/'
const out = resolve(compact ? output + 'samples' : 'test-results/p27/samples')
await mkdir(out, { recursive: true })
const tools = resolve('test-results/p27/godot')
const home = compact ? resolve(output + 'godot') : tools
const template = compact
  ? resolve(output + 'godot-4.6.1-stable/bin/godot.web.template_release.wasm32.nothreads.zip')
  : resolve(tools, 'web_nothreads_release.zip')
const godot = process.env.GODOT4 || resolve(tools, 'Godot_v4.6.1-stable_win64_console.exe')
async function sample(id) {
  const root = resolve('Client/Samples', id)
  const files = {
    'game.json': await readFile(resolve(root, 'game.json')),
    'cover.png': cover(id),
  }
  let parts = 0
  if (id === 'moonhop') {
    const src = resolve(home, 'source')
    await mkdir(src, { recursive: true })
    for (const name of ['project.godot', 'Orbit.gd', 'Orbit.tscn'])
      await copyFile(resolve(root, name), resolve(src, name))
    if (orbit) {
      const path = resolve(src, 'Orbit.gd')
      const script = (await readFile(path, 'utf8')).replace(
        /    draw_string\(ThemeDB.*$/m,
        '    _draw_score(center,radius)',
      )
      if (!script.includes('_draw_score')) throw Error('Orbit score drawing changed')
      await writeFile(path, script + '\n' + (await readFile(resolve(root, 'VectorScore.gdinc'), 'utf8')))
    }
    const preset = await readFile(resolve(root, 'export_presets.cfg'), 'utf8')
    await writeFile(
      resolve(src, 'export_presets.cfg'),
      preset + '\ncustom_template/release="' + template.replaceAll('\\', '/') + '"\n',
    )
    execFileSync(
      godot,
      ['--headless', '--path', src, '--export-release', 'Web', resolve(home, 'moon.html')],
      { windowsHide: true, timeout: 60000 },
    )
    for (const file of [
      'moon.pck',
      'moon.js',
      'moon.audio.worklet.js',
      'moon.audio.position.worklet.js',
    ])
      files[file] = await readFile(resolve(home, file))
    const licenses = {}
    for (const file of ['Godot-LICENSE', 'Godot-COPYRIGHT'])
      licenses[file] = await readFile(resolve(tools, file + '.txt'), 'utf8')
    files['licenses.json'] = Buffer.from(JSON.stringify(licenses))
    const wasm = await readFile(resolve(home, 'moon.wasm'))
    if (compact) {
      // Published releases share sub-MiB compressed fragments by digest.
      // A fragment is an independent HTTP content coding, decoded natively.
      if (orbit) {
        files['moon.jsbr'] = await promisify(brotliCompress)(files['moon.js'])
        delete files['moon.js']
      }
      const size = orbit ? 4930000 : 4 * 1024 ** 2
      parts = Math.ceil(wasm.length / size)
      const compress = promisify(brotliCompress)
      const packed = await Promise.all(
        Array.from({ length: parts }, (_, i) => compress(wasm.subarray(i * size, (i + 1) * size))),
      )
      packed.forEach((file, i) => {
        if (file.length > 1024 ** 2) throw Error('Engine fragment exceeds release cache limit')
        files['runtime-' + i + '.wasmbr'] = file
      })
      console.log(
        'Godot 2D',
        wasm.length,
        'bytes →',
        packed.reduce((n, f) => n + f.length, 0),
        'Brotli',
        parts,
        'chunks',
      )
    } else {
      const packed = gzipSync(wasm, { level: 6 })
      const size = 5 * 1024 ** 2
      for (let pos = 0; pos < packed.length; pos += size)
        files['runtime-' + parts++ + '.bin'] = packed.subarray(pos, pos + size)
      console.log('Godot Web', wasm.length, 'bytes →', packed.length, 'gzip', parts, 'chunks')
    }
  }
  const result = await build({
    root,
    configFile: false,
    logLevel: 'error',
    base: './',
    define: { __PARTS__: String(parts), __BROTLI__: String(compact) },
    build: { write: false, target: 'es2022', modulePreload: false },
  })
  for (const asset of result.output)
    files[asset.fileName] = Buffer.from(asset.type === 'chunk' ? asset.code : asset.source)
  if (orbit && id === 'moonhop')
    files['index.html'] = Buffer.from(files['index.html'].toString().replace('./moon.js', './moon.jsbr'))
  for (const [name, data] of Object.entries(files))
    if (data.length > 8 * 1024 ** 2) throw Error('Oversize: ' + name)
  const zip = zipSync(files, { mtime: new Date('2022-01-01T00:00:00Z') })
  await writeFile(resolve(out, id + '.zip'), zip)
  console.log(id + '.zip', zip.length, 'bytes')
}
await sample('skyline')
if (existsSync(godot) && existsSync(template)) await sample('moonhop')
else if (compact) throw Error('Prepare the editor and 2D template. See docs/P30_P31_Engine.md')
else if (process.argv.includes('--godot'))
  throw Error('Prepare the Web template and GODOT4 first. See docs/P21_P24_SDK.md')
else console.log('Godot export not configured. See docs/P21_P24_SDK.md')
