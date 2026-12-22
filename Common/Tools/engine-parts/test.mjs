import { convert, listen } from '../engine-parts.mjs'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { chromium, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { zipSync, unzipSync } from 'fflate'
const base = 'test-results/p50/parts'
await mkdir(base, { recursive: true })
const report = { complete: false, roundTrips: [], browsers: [] }
const check = async (wasm, mode, archive) => {
  const files = unzipSync((await convert(archive, 'restore')).buffer)
  const result = files[mode === 'godot' ? 'moon.wasm' : 'star.wasm']
  assert(result && wasm.equals(result), 'different Wasm')
  return files
}
const tiny = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])
await assert.rejects(convert(Buffer.from('test'), 'godot'))
await assert.rejects(convert(Buffer.from(zipSync({ 'a.wasm': tiny, 'b.wasm': tiny })), 'unity'))
const paths = 'test-results/p50/unity/'
for (const mode of ['unity', 'godot']) {
  const dir =
    mode === 'unity' && existsSync(paths + 'last.txt')
      ? join((await readFile(paths + 'last.txt', 'utf8')).trim(), 'Star/Build')
      : 'test-results/p40/godot'
  const name = mode === 'unity' ? 'Star' : 'moon'
  const source = join(dir, name + '.wasm')
  const original = existsSync(source) ? await readFile(source) : tiny
  const exported =
    mode === 'unity' ? original : Buffer.from(zipSync({ 'export/moon.wasm': original }, { level: 0 }))
  const parts = await convert(exported, mode)
  await check(original, mode, parts.buffer)
  const files = unzipSync(parts.buffer)
  const manifest = JSON.parse(Buffer.from(files['parts.json']))
  const first = manifest.parts[0].file
  assert(manifest.parts.every((p) => p.bytes <= 1048576))
  const missing = { ...files }
  delete missing[first]
  await assert.rejects(convert(Buffer.from(zipSync(missing, { level: 0 })), 'restore'))
  if (manifest.parts.length >= 2) {
    const wrong = { ...files, [first]: files[manifest.parts[1].file] }
    await assert.rejects(convert(Buffer.from(zipSync(wrong, { level: 0 })), 'restore'))
  }
  files[first][0] ^= 255
  await assert.rejects(convert(Buffer.from(zipSync(files, { level: 0 })), 'restore'))
  const sample = mode === 'unity' ? paths + 'star-probe.zip' : 'test-results/p40/samples/moonhop.zip'
  let sampleMatches = false
  if (original !== tiny && existsSync(sample)) {
    const out = await check(original, mode, await readFile(sample))
    for (const ext of mode === 'unity' ? ['.data', '.framework.js'] : ['.pck', '.js']) {
      assert((await readFile(join(dir, name + ext))).equals(out[name.toLowerCase() + ext]))
    }
    sampleMatches = true
  }
  const row = {
    mode,
    bytes: original.length,
    parts: parts.parts,
    sampleMatches,
    roundTrip: true,
    missingRejected: true,
    damagedRejected: true,
    wrongRejected: manifest.parts.length >= 2,
  }
  report.roundTrips.push(row)
  console.log(row)
}
const server = listen(6518)
await once(server, 'listening')
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage({
        viewport: { width: 320, height: 640 },
        isMobile: true,
        hasTouch: true,
        acceptDownloads: true,
      })
      page.setDefaultTimeout(8500)
      await page.goto('http://127.0.0.1:6518/')
      await page.tap('[data-mode=godot]')
      await page.setInputFiles('input', {
        name: 'unit.wasm',
        mimeType: 'application/wasm',
        buffer: tiny,
      })
      await page.tap('[type=submit]')
      await page.waitForSelector('a:visible')
      assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
      await page.screenshot({ path: base + '/' + engine.name() + '.png', fullPage: true })
      const [dl] = await Promise.all([page.waitForEvent('download'), page.tap('a')])
      const parts = await readFile(await dl.path())
      await page.setViewportSize({ width: 844, height: 390 })
      await page.tap('[data-mode=restore]')
      await page.setInputFiles('input', { name: 'unit.zip', mimeType: 'application/zip', buffer: parts })
      await page.tap('[type=submit]')
      await page.waitForSelector('a:visible')
      const [dl2] = await Promise.all([page.waitForEvent('download'), page.tap('a')])
      assert(tiny.equals(unzipSync(await readFile(await dl2.path()))['moon.wasm']))
      assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
      report.browsers.push(engine.name())
      console.log(engine.name(), 'OK')
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
}
report.complete = true
await writeFile(base + '/results.json', JSON.stringify(report, null, 2))
