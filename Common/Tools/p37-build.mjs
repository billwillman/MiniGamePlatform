import { build } from 'vite'
import { zipSync } from 'fflate'
import { crc32, deflateSync } from 'node:zlib'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const outDir = process.argv[2] ?? 'dist-p39'
if (!['dist-p50', 'dist-p39', 'dist-p37-test'].includes(outDir)) throw Error('Invalid P37 output')
await build({
  configFile: false,
  root: 'Server',
  logLevel: 'warn',
  build: {
    outDir,
    ssr: 'src/entries/referee.ts',
    emptyOutDir: false,
    target: 'node20',
    rollupOptions: { output: { entryFileNames: 'referee.mjs' } },
  },
  ssr: { noExternal: ['@mini/contracts'], external: ['pg', 'ws'] },
})
const root = 'Client/Samples/comet'
const sample = await build({
  configFile: false,
  root,
  base: './',
  logLevel: 'warn',
  build: { write: false, modulePreload: false, target: 'es2022' },
})
function cover() {
  const u32 = (n) => {
    const b = Buffer.alloc(4)
    b.writeUInt32BE(n)
    return b
  }
  function chunk(id, bytes) {
    const body = Buffer.concat([Buffer.from(id), bytes])
    return Buffer.concat([u32(bytes.length), body, u32(crc32(body))])
  }
  const w = 360,
    h = 480,
    row = w * 3 + 1,
    data = Buffer.alloc(row * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = Math.abs(x - 180),
        sy = Math.abs(y - 195)
      const lit = Math.sqrt(sx / 105) + Math.sqrt(sy / 140) < 1
      const track = Math.abs(((x + 18) % 72) - 36) < 25 && y > 80 && y < 410
      const rgb = lit
        ? [255, 213, 118]
        : track && sx < 25 && y > 390
          ? [99, 245, 204]
          : (x * 61 + y * 97) % 709 === 7
            ? [200, 225, 255]
            : track
              ? [34, 60 + y * 0.05, 93]
              : [14, 20 + y * 0.04, 49 + y * 0.06]
      data.set(rgb, y * row + 1 + 3 * x)
    }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(w), u32(h), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
const files = { 'game.json': await readFile(root + '/game.json'), 'cover.png': cover() }
for (const item of sample.output)
  files[item.fileName] = Buffer.from(item.type === 'chunk' ? item.code : item.source)
const target = 'Server/' + outDir + '/samples'
await mkdir(target, { recursive: true })
await writeFile(target + '/comet-dash.zip', zipSync(files, { mtime: new Date(2000, 0, 1) }))
if (outDir === 'dist-p50') {
  const game = JSON.parse(files['game.json'])
  Object.assign(game, {
    id: 'comet-drift',
    title: '流星闪避',
    hint: '拖动或点按，让飞船避开亮起的红色轨道',
    accent: '#ff8088',
    multiplayer: { template: 'drift-v1', seats: 8, hz: 20 },
  })
  game.sdk.boards[0].title = '安全回合'
  game.sdk.achievements[0].title = '闪避高手'
  const page = files['index.html']
    .toString()
    .replace('<body>', '<body data-mode="drift">')
    .replaceAll('星光接力', game.title)
  await writeFile(
    target + '/comet-drift.zip',
    zipSync(
      { ...files, 'game.json': Buffer.from(JSON.stringify(game)), 'index.html': Buffer.from(page) },
      { mtime: new Date(2000, 0, 1) },
    ),
  )
}
