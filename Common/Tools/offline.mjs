import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const digest = (body) => createHash('sha256').update(body).digest('hex')
// Only compile trusted single-entry samples. Never point this at the upload store.
export async function offlineBundle(ids, outDir) {
  const player = join('Client/Player', outDir)
  const storage = join(player, 'local-games')
  await mkdir(storage, { recursive: true })
  const index = []
  for (const id of ids) {
    const from = join('Client/Samples', id, 'dist')
    const manifest = JSON.parse(await readFile(join(from, 'game.json'), 'utf8'))
    let html = await readFile(join(from, 'index.html'), 'utf8')
    for (const [tag, file] of html.matchAll(
      /<(?:script|link)[^>]+(?:src|href)="\.\/(assets\/[\w.-]+)"[^>]*>(?:<\/script>)?/g,
    )) {
      const source = await readFile(join(from, file), 'utf8')
      html = html.replace(tag, () =>
        file.endsWith('.js')
          ? '<script type="module">' + source.replaceAll('</script', '<\\/script') + '</script>'
          : '<style>' + source + '</style>',
      )
    }
    html = html.replace(
      '<head>',
      `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">`,
    )
    if (/(?:href|src)="\.\//.test(html) || !html.includes('<script type="module">'))
      throw Error('Offline sample has external dependencies: ' + id)
    const data = JSON.stringify({ manifest, html }),
      hash = digest(data),
      name = id + '-' + hash + '.json'
    await writeFile(join(storage, name), data)
    index.push({
      id,
      title: manifest.title,
      hash,
      bytes: Buffer.byteLength(data),
      url: '/local-games/' + name,
    })
  }
  await writeFile(join(player, 'local-games.json'), JSON.stringify(index))
  const app = await readFile(join(player, 'playback.html'), 'utf8')
  const paths = [
    '/playback.html',
    '/mark.svg',
    '/local-games.json',
    '/app.webmanifest',
    ...Array.from(app.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), (m) => m[1]),
  ]
  const worker =
    (await readFile('Client/Player/src/cache/offline-worker.js', 'utf8')) +
    (['dist-p39', 'dist-p50'].includes(outDir)
      ? '\n' + (await readFile('Client/Player/src/cache/alert-worker.js', 'utf8'))
      : '')
  const version = digest(worker + app + JSON.stringify(index)).slice(0, 16)
  await writeFile(
    join(player, 'sw.js'),
    'const paths=' + JSON.stringify(paths) + ', version="' + version + '"\n' + worker,
  )
}
