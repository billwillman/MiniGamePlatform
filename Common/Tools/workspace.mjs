// Local sample host. Only built, in-repository examples are served here.
import { build, createServer as createVite, preview } from 'vite'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, relative, isAbsolute, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const mode = process.argv[2]
if (!['dev', 'build', 'preview'].includes(mode)) throw Error('Expected dev, build or preview')
const root = fileURLToPath(new URL('../../', import.meta.url))
const player = resolve(root, 'Client/Player')
const ids = JSON.parse(await readFile(resolve(player, 'public/catalog.json'), 'utf8'))
if (
  !Array.isArray(ids) ||
  !ids.length ||
  new Set(ids).size !== ids.length ||
  ids.some((id) => typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id))
)
  throw Error('Invalid local catalog')
const host = '127.0.0.1'
const port = Number(process.env.PLAYER_PORT || 5173)
const gamePort = port + 1
const advanced = ['p18', 'p20'].includes(process.env.VITE_PHASE)
const options = {
  root: player,
  configFile: false,
  server: { host, port, strictPort: true },
  preview: { host, port, strictPort: true },
  build: {
    target: 'es2022',
    outDir:
      process.env.VITE_P50 === '1'
        ? 'dist-p50'
        : process.env.VITE_P39 === '1'
          ? 'dist-p39'
          : process.env.VITE_NEXT === '1'
            ? 'dist-p27'
            : process.env.VITE_MULTIPLAYER === '1'
              ? 'dist-p19'
              : advanced
                ? 'dist-' + process.env.VITE_PHASE
                : 'dist',
    rollupOptions: advanced
      ? { input: [resolve(player, 'index.html'), resolve(player, 'playback.html')] }
      : undefined,
  },
}
const sample = (id) => resolve(root, 'Client/Samples', id)
if (mode !== 'preview') {
  for (const id of ids) {
    const watcher = await build({
      plugins: [
        {
          name: 'game-manifest',
          async generateBundle() {
            const file = resolve(sample(id), 'game.json')
            this.addWatchFile(file)
            this.emitFile({ type: 'asset', fileName: 'game.json', source: await readFile(file) })
          },
        },
      ],
      root: sample(id),
      base: './',
      configFile: false,
      logLevel: 'warn',
      build: { target: 'es2022', modulePreload: false, watch: mode === 'dev' ? {} : null },
    })
    if (mode === 'dev')
      await new Promise((ok, fail) => {
        watcher.on('event', (e) => {
          if (e.code === 'END') ok()
          if (e.code === 'ERROR') {
            console.error(e.error)
            fail(e.error)
          }
        })
      })
  }
}
if (mode === 'build') {
  await build(options)
} else {
  const types = {
    '.js': 'text/javascript',
    '.html': 'text/html',
    '.json': 'application/json',
    '.css': 'text/css',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
  }
  const games = createServer(async (req, res) => {
    try {
      const [, id, ...parts] = new URL(req.url, 'http://localhost').pathname.split('/')
      const path = parts.join('/') || 'index.html'
      const mime = types[extname(path)]
      if (
        !['GET', 'HEAD'].includes(req.method) ||
        !ids.includes(id) ||
        !mime ||
        !/^[A-Za-z0-9_.\/-]+$/.test(path)
      )
        throw Error()
      const dir = resolve(sample(id), 'dist')
      const file = resolve(dir, path)
      const rel = relative(dir, file)
      if (rel.startsWith('..') || isAbsolute(rel)) throw Error()
      const data = await readFile(file)
      const origin = 'http://' + host + ':' + gamePort + '/' + id + '/'
      res.writeHead(200, {
        'Content-Type': mime,
        'X-Content-Type-Options': 'nosniff',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "default-src 'none'; script-src " +
          origin +
          '; style-src ' +
          origin +
          '; img-src ' +
          origin +
          '; frame-ancestors http://' +
          host +
          ':' +
          port +
          "; base-uri 'none'; form-action 'none'",
      })
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end('Not found')
    }
  })
  games.listen(gamePort, host)
  if (mode === 'dev') {
    const server = await createVite(options)
    await server.listen()
    server.printUrls()
  } else (await preview(options)).printUrls()
  console.log('Sample host: http://' + host + ':' + gamePort)
}
