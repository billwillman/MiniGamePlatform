import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Problem } from './problem'

export type Engine = 'godot' | 'unity'
let sdk: Buffer | undefined

// Accept just one web export. Never run creator HTML, loader code or a native editor here.
export async function engineImport(
  data: Map<string, Buffer>,
  owner: string,
): Promise<Engine | undefined> {
  const names = [...data.keys()]
  const wasm = names.filter((p) => p.endsWith('.wasm'))
  if (names.some((p) => p.endsWith('.wasmbr'))) return
  if (
    !wasm.length &&
    data.has('game.json') &&
    data.has('part-0.bin') &&
    names.some((p) => p.endsWith('.framework.js') && data.has(p.slice(0, -13) + '.data'))
  )
    return 'unity'
  if (wasm.length !== 1) return
  const raw = wasm[0].slice(0, -5)
  const engine: Engine | undefined = ['.loader.js', '.framework.js', '.data'].every((x) =>
    data.has(raw + x),
  )
    ? 'unity'
    : data.has(raw + '.js') && data.has(raw + '.pck')
      ? 'godot'
      : undefined
  if (!engine) return
  const pages = names.filter((p) => p.endsWith('.html'))
  if (pages.length !== 1) throw new Problem('请只打包一个 Web 导出目录和一个入口页面')
  const page = pages[0],
    prefix = page.slice(0, page.lastIndexOf('/') + 1)
  if (prefix) {
    if (!names.every((p) => p.startsWith(prefix))) throw new Problem('请只打包 Web 导出目录内的文件')
    for (const p of names) {
      const b = data.get(p)!
      data.delete(p)
      data.set(p.slice(prefix.length), b)
    }
  }
  const base = raw.slice(prefix.length),
    unity = engine === 'unity'
  const html = data.get(page.slice(prefix.length))!
  if (html.length > 262144) throw new Problem('入口过大')
  if (data.has('game.json')) return engine
  const template = html.toString('utf8')
  if (!template.includes(unity ? 'createUnityInstance' : 'GODOT_CONFIG'))
    throw new Problem('自定义启动页请提供 game.json、cover.png 和 index.html')
  if ([...data.keys()].some((x) => /^fp-host\./i.test(x)))
    throw new Problem('请移除与平台启动页同名的 fp-host 文件')
  const title = (
    template
      .match(/<title>([^<]+)<\/title>/i)?.[1]
      .replace(/^Unity WebGL Player\s*\|\s*/i, '')
      .trim() || base.split('/').pop()!
  ).slice(0, 80)
  const id =
    engine +
    '-' +
    createHash('sha256')
      .update(JSON.stringify([owner, base, title]))
      .digest('hex')
      .slice(0, 20)
  const cover =
    data.get('cover.png') ||
    data.get(base + '.icon.png') ||
    data.get('TemplateData/webgl-logo.png') ||
    data.get(base + '.png')
  data.set(
    'cover.png',
    cover ||
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMoD333HwAFuwK6Aou7yQAAAABJRU5ErkJggg==',
        'base64',
      ),
  )
  data.set(
    'game.json',
    Buffer.from(
      JSON.stringify({
        version: 1,
        id,
        title,
        genre: '休闲',
        hint: '点击开始',
        takeover: 'fresh',
        accent: '#7755ee',
        renderers: ['webgl2'],
        offline: 'online',
      }),
    ),
  )
  // Replace the stock inline template in the playable copy only. The private ZIP is byte-for-byte unchanged.
  const loader = base + (unity ? '.loader.js' : '.js')
  data.delete(page.slice(prefix.length))
  data.set(
    'index.html',
    Buffer.from(
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="fp-host.css"><body><canvas id="${unity ? 'unity-canvas' : 'canvas'}" tabindex="0"></canvas><script src="fp-host.sdk.js"></script><script src="${loader}"></script><script src="fp-host.js"></script>`,
    ),
  )
  data.set(
    'fp-host.css',
    Buffer.from(
      'html,body,canvas{margin:0;display:block;width:100%;height:100%;overflow:hidden;touch-action:none;background:#101123}',
    ),
  )
  sdk ??= await readFile(join(dirname(fileURLToPath(import.meta.url)), 'flipplay.js'))
  data.set('fp-host.sdk.js', sdk)
  // Godot 4.6 calls audioWorklet.addModule even on insecure HTTP. Let the
  // engine choose its silent driver in this game's sandbox only.
  const run = unity
    ? `window.FlipGame=window.FlipPlay.installEngine();
 createUnityInstance(document.querySelector('canvas'),{frameworkUrl:'${base}.framework.js',codeUrl:'${base}.wasm',dataUrl:'${base}.data',companyName:'FlipPlay',productName:'WebGame',productVersion:'1',streamingAssetsUrl:'StreamingAssets',devicePixelRatio:1,cacheControl:()=> 'no-store'})`
    : `if(!window.isSecureContext && !(window.BaseAudioContext && 'audioWorklet' in BaseAudioContext.prototype)){
   window.AudioContext=undefined;
   window.webkitAudioContext=undefined;
   console.warn('Godot audio needs HTTPS. Starting this HTTP preview without sound.');
 }
 window.FlipPlay=window.FlipPlay.installEngine();
 new Engine({executable:'${base}',mainPack:'${base}.pck',persistentPaths:[],focusCanvas:false,canvas:document.querySelector('canvas')}).startGame()`
  // Engine loaders can cancel the final read once byteLength matches. Fully consume the
  // original module/data pack. The optimized module streams via fp-loader.js instead.
  const fetchAsset = `(() => {
   const fetchFile=window.fetch.bind(window),asset=new URL('${base}${unity ? '.data' : '.pck'}',location.href)
   window.fetch=async (input,options)=>{
     const url=new URL(input.url||input,document.baseURI)
     const rawModule=url.pathname===new URL('${base}.wasm',location.href).pathname&&!document.querySelector('script[src="fp-loader.js"]')
     if(url.origin!==asset.origin||(!rawModule&&url.pathname!==asset.pathname))return fetchFile(input,options)
     const response=await fetchFile(input,{...options,credentials:'omit'})
     if(!response.ok)return response
     const body=await response.arrayBuffer()
     return new Response(body,{headers:{'Content-Type':rawModule?'application/wasm':'application/octet-stream','Content-Length':String(body.byteLength)}})
   }
 })();`
  data.set(
    'fp-host.js',
    Buffer.from(
      fetchAsset + run + '.catch(e=>{console.error(e);window.dispatchEvent(new Event("error"))})',
    ),
  )
  return engine
}
