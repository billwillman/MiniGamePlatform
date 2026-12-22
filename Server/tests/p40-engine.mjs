import { chromium } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { inspectTrial, constrainedProfile } from '../deploy/trials.mjs'

// An SDK handshake by itself cannot prove WebGL made it to the compositor.
async function visible(probe, jpeg) {
  if (!jpeg) return false
  return probe.evaluate(async (raw) => {
    const image = new Image()
    image.src = 'data:image/jpeg;base64,' + raw
    await image.decode()
    const c = document.createElement('canvas')
    c.width = image.width
    c.height = image.height
    const g = c.getContext('2d')
    g.drawImage(image, 0, 0)
    const p = g.getImageData(0, 0, c.width, c.height).data
    let moon = 0,
      planet = 0,
      star = 0
    for (let i = 0; i < p.length; i += 4) {
      const [r, g, b] = [p[i], p[i + 1], p[i + 2]]
      if (r > 195 && g > 223 && b > 215) moon++
      if (r < 122 && g > 125 && b > 130 && b > r + 36) planet++
      if (r > 214 && g > 159 && b < 195) star++
    }
    return moon > 200 && planet > 1800 && star > 45
  }, jpeg.toString('base64'))
}

export async function coldStarts(origins, url, manifest, out, item) {
  const rows = [],
    browser = await chromium.launch()
  const save = async (complete, summary) =>
    writeFile(
      join(out, 'windows.json'),
      JSON.stringify(
        {
          complete,
          simulated: true,
          engine: browser.version(),
          sha256: item.sha256,
          profile: constrainedProfile,
          summary,
          rows,
        },
        null,
        2,
      ),
    )
  try {
    const probe = await browser.newPage()
    for (let i = 1; i <= 10; i++) {
      const { report, screenshot } = await inspectTrial(
        browser,
        origins,
        url,
        manifest,
        constrainedProfile,
      )
      const rendered = await visible(probe, screenshot)
      const { readyMs, interactiveMs, bytes, errors, resumed } = report
      if (screenshot) await writeFile(join(out, 'cold-' + i + '.jpg'), screenshot)
      rows.push({ round: i, readyMs, interactiveMs, bytes, rendered, resumed, errors })
      console.log('cold', i, readyMs, interactiveMs, bytes, rendered, errors)
      await save(false)
    }
    const ready = rows
      .map((r) => r.readyMs)
      .filter(Number.isFinite)
      .sort((a, b) => a - b)
    const summary = {
      medianMs: (ready[4] + ready[5]) / 2,
      p95Ms: ready[9],
      over5000: ready.filter((x) => x > 5000).length,
      timeouts: 10 - ready.length,
      blank: rows.filter((r) => !r.rendered).length,
      bytes: item.bytes,
      firstScreenTarget: item.bytes < 3 * 1024 ** 2,
      withinRecommendationLimit: item.bytes <= 4 * 1024 ** 2,
    }
    const valid = rows.every(
      (r) =>
        r.rendered &&
        r.bytes === item.bytes &&
        r.errors.length === 0 &&
        r.readyMs &&
        r.interactiveMs &&
        r.resumed,
    )
    await save(valid, summary)
    assert(valid, 'Cold Godot trial failed, see windows.json')
  } finally {
    await browser.close()
  }
}
