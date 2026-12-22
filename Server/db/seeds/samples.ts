import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { unzipSync, zipSync } from 'fflate'
type SeedConnection = { query(text: string): Promise<{ rows: unknown[] }> }
import type { Publishing } from '../../src/modules/publishing/service'

export async function seed(db: SeedConnection, publishing: Publishing, dir: string) {
  if ((await db.query("SELECT 1 FROM local_seeds WHERE name='samples-v1'")).rows.length) return
  const ids: string[] = JSON.parse(await readFile(join(dir, 'ids.json'), 'utf8'))
  if (import.meta.env.VITE_P50 === '1' && process.env.P40_SWITCH_FIXTURES === '51') {
    if (!basename(process.env.P9_DATA ?? '').startsWith('flipplay-p39-'))
      throw Error('Switch test requires temporary storage')
    // Distinct game ids and snapshots, with a real engine every eighth card.
    for (let i = 0; i < 51; i++) {
      const sample = i % 16 === 7 ? 'pulse' : i % 16 === 15 ? 'moonhop' : ids[i % ids.length]
      const files = unzipSync(await readFile(join(dir, sample + '.zip')))
      const card = JSON.parse(Buffer.from(files['game.json']).toString('utf8'))
      const n = String(i + 1).padStart(2, '0')
      card.id = 'switch-' + n + '-' + sample
      card.title = n + ' ' + card.title
      if (card.locales?.en?.title) card.locales.en.title = n + ' ' + card.locales.en.title
      files['game.json'] = Buffer.from(JSON.stringify(card))
      const { snapshot, revision } = await publishing.upload(Buffer.from(zipSync(files, { level: 1 })))
      await publishing.decide(card.id, { action: 'publish', reviewed: true, snapshot, revision })
    }
    await db.query("INSERT INTO local_seeds VALUES ('samples-v1')")
    return
  }
  for (const id of ids) {
    const { snapshot, revision } = await publishing.upload(await readFile(join(dir, id + '.zip')))
    const game = (await publishing.projects()).find((g) => g.id === id)!
    if (!game.live)
      await publishing.decide(id, { action: 'publish', reviewed: true, snapshot, revision })
  }
  await db.query("INSERT INTO local_seeds VALUES ('samples-v1')")
}
