import { build } from 'vite'
import { zipSync } from 'fflate'
import { mkdir, writeFile } from 'node:fs/promises'
import { crc32, deflateSync } from 'node:zlib'
import { join } from 'node:path'

// Procedural box art keeps this build independent of browser or image tooling.
function cover(tide) {
  const width = 480,
    height = 640,
    row = width * 3 + 1
  const pixels = Buffer.alloc(row * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = x / width,
        v = y / height
      const base = tide ? [8, 27, 54] : [41, 19, 54]
      const glow = tide ? [11, 158, 155] : [226, 90, 64]
      let rgb = base.map((a, i) => a + (glow[i] - a) * Math.min(1, v * 1.8))
      if (Math.hypot(x - 240, y - 294) < 152) rgb = tide ? [116, 255, 224] : [255, 216, 114]
      if ((x * 7 + y * 43) % 14337 === 11 && v < 0.36) rgb = [255, 255, 255]
      for (let k = 0; k < 4; k++) {
        const phase = u * 9 + k * 2
        const h = 0.51 + k * 0.083 + Math.sin(phase) * 0.04 + Math.cos(phase * 2.6) * 0.025
        if (v > h) rgb = base.map((a, i) => a + (glow[i] - a) * (0.58 - k * 0.18))
      }
      pixels.set(rgb, y * row + 1 + 3 * x)
    }
  const uint = (n) => {
    const b = Buffer.alloc(4)
    b.writeUInt32BE(n)
    return b
  }
  const chunk = (name, buf) => {
    const payload = Buffer.concat([Buffer.from(name), buf])
    return Buffer.concat([uint(buf.length), payload, uint(crc32(payload))])
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([uint(width), uint(height), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
const dest =
  process.env.VITE_P50 === '1'
    ? 'Server/dist-p50/samples'
    : process.env.VITE_P39 === '1'
      ? 'Server/dist-p39/samples'
      : 'Server/dist-p27/samples'
await mkdir(dest, { recursive: true })
for (const tide of [false, true]) {
  const id = tide ? 'tide-rally' : 'sun-rally'
  const manifest = {
    version: 1,
    id,
    title: tide ? '潮汐竞渡' : '逐日双星',
    genre: '联机策略',
    hint: '同时分配九点能量，三轮争夺最高分',
    takeover: 'fresh',
    accent: tide ? '#74ffe0' : '#ffd872',
    offline: 'online',
    inputs: ['tap'],
    orientation: 'any',
    platforms: ['mobile', 'desktop'],
    multiplayer: { template: 'rally-v1', seats: tide ? 4 : 2 },
  }
  const built = await build({
    configFile: false,
    root: 'Client/Samples/rally',
    base: './',
    logLevel: 'error',
    define: { 'import.meta.env.VITE_RALLY': JSON.stringify(tide ? 'tide' : 'sun') },
    build: { write: false, modulePreload: false, target: 'es2022' },
  })
  const files = { 'game.json': Buffer.from(JSON.stringify(manifest)), 'cover.png': cover(tide) }
  for (const asset of built.output)
    files[asset.fileName] = Buffer.from(asset.type === 'chunk' ? asset.code : asset.source)
  await writeFile(join(dest, id + '.zip'), zipSync(files, { mtime: new Date(2000, 0, 1) }))
}
