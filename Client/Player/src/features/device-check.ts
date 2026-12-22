import type { Game } from '../feed/catalog'
import './device-check.css'

const round = (n: number) => Math.round(n * 10) / 10
const heap = () => {
  const bytes = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
    ?.usedJSHeapSize
  return bytes ? round(bytes / 1048576) : null
}
export class DeviceCheck {
  private readonly badge = document.createElement('button')
  private readonly sheet = document.createElement('dialog')
  private readonly values = document.createElement('dl')
  private readonly note = document.createElement('p')
  private readonly bins = new Uint32Array(1001)
  private game = ''
  private version = ''
  private backend = ''
  private readyMs: number | null = null
  private started = 0
  private firstDrawMs: number | null = null
  private count = 0
  private elapsed = 0
  private slow = 0
  private peak: number | null = null
  private offline = 0
  private backgrounds = 0
  private sizes = new Set<string>()
  private current = ''
  get open() {
    return this.sheet.open
  }
  constructor(sync: () => void) {
    this.badge.className = 'qa-toggle'
    this.badge.setAttribute('aria-label', '设备验收')
    this.badge.textContent = '设备验收'
    document.querySelector('.stage-top')!.append(this.badge)
    this.sheet.id = 'device-check'
    this.sheet.setAttribute('aria-labelledby', 'device-heading')
    const head = document.createElement('header')
    const title = document.createElement('h2')
    title.id = 'device-heading'
    title.textContent = '设备验收'
    const close = document.createElement('button')
    close.textContent = '关闭'
    close.onclick = () => this.sheet.close()
    head.append(title, close)
    const save = document.createElement('button')
    save.textContent = '导出本次报告'
    save.className = 'qa-save'
    save.onclick = () => {
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(this.snapshot(), null, 2)], { type: 'application/json' }),
      )
      const link = document.createElement('a')
      link.href = url
      link.download = 'flipplay-device-' + this.game + '-' + Date.now() + '.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    }
    this.sheet.append(head, this.note, this.values, save)
    document.body.append(this.sheet)
    this.badge.onclick = () => {
      this.render()
      this.sheet.showModal()
      sync()
    }
    this.sheet.onclose = sync
    addEventListener('resize', () => {
      this.size()
      if (this.open) this.render()
    })
    addEventListener('offline', () => {
      this.offline++
    })
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.backgrounds++
    })
  }
  private size() {
    this.current = innerWidth + ' × ' + innerHeight
    if (this.sizes.size < 16) this.sizes.add(this.current)
  }
  attach(game: Game) {
    this.game = game.id
    this.version = game.snapshot ?? ''
    this.backend = game.renderers ? '等待渲染器' : 'Canvas 2D'
    this.bins.fill(0)
    this.sizes.clear()
    this.size()
    this.started = this.elapsed = this.count = this.slow = this.offline = this.backgrounds = 0
    this.firstDrawMs = this.readyMs = this.peak = null
    this.badge.textContent = '设备验收'
  }
  renderer(value: string) {
    this.backend = value
  }
  ready(ms: number) {
    this.readyMs ??= ms
  }
  begin() {
    if (this.firstDrawMs === null) this.started = performance.now()
  }
  drawn = () => {
    if (this.started && this.firstDrawMs === null)
      this.firstDrawMs = round(performance.now() - this.started)
  }
  frames = (values: number[]) => {
    for (const dt of values) {
      this.bins[Math.min(1000, Math.ceil(dt))]++
      this.elapsed += dt
      this.count++
      if (dt > 50) this.slow++
    }
    const mb = heap()
    if (mb !== null) this.peak = Math.max(mb, this.peak ?? 0)
    this.badge.textContent = '验收 · ' + Math.round((this.count * 1000) / this.elapsed) + ' FPS'
    if (this.open) this.render()
  }
  private percentile(q: number) {
    if (!this.count) return null
    let n = Math.ceil(this.count * q)
    for (let i = 0; i < this.bins.length; i++) if ((n -= this.bins[i]) <= 0) return i
    return null
  }
  private snapshot() {
    return {
      schema: 'flipplay.device.v1',
      recorded: new Date().toISOString(),
      game: this.game,
      snapshot: this.version,
      renderer: this.backend,
      viewport: this.current,
      viewports: [...this.sizes],
      pixelRatio: devicePixelRatio,
      readyMs: this.readyMs,
      firstDrawMs: this.firstDrawMs,
      frames: this.count,
      seconds: round(this.elapsed / 1000),
      fps: this.count ? round((this.count * 1000) / this.elapsed) : null,
      frameP95Ms: this.percentile(0.95),
      frameP99Ms: this.percentile(0.99),
      over50Ms: this.slow,
      hostHeapPeakMiB: this.peak,
      offline: this.offline,
      backgrounds: this.backgrounds,
    }
  }
  private render() {
    const d = this.snapshot()
    this.note.textContent = d.game + '  /  ' + d.renderer + '  /  ' + d.viewport
    const time = (n: number | null) => (n === null ? '待采样' : n + ' ms')
    const frame = (n: number | null) => (n === 1000 ? '≥ 1000 ms' : time(n))
    const labels = [
      ['平均帧率', d.fps === null ? '待游玩' : d.fps + ' FPS'],
      ['采样时长', d.seconds + ' s'],
      ['演示就绪', time(d.readyMs)],
      ['接管到首帧', time(d.firstDrawMs)],
      ['帧间隔 P95', frame(d.frameP95Ms)],
      ['帧间隔 P99', frame(d.frameP99Ms)],
      ['超过 50 ms', d.over50Ms + ' 帧'],
      ['宿主 JS 堆峰值', d.hostHeapPeakMiB === null ? '未提供' : d.hostHeapPeakMiB + ' MiB'],
      ['断网次数', String(d.offline)],
      ['切后台次数', String(d.backgrounds)],
    ]
    this.values.replaceChildren()
    for (const [label, value] of labels) {
      const tile = document.createElement('div')
      const dt = document.createElement('dt'),
        dd = document.createElement('dd')
      dt.textContent = label
      dd.textContent = value
      tile.append(dt, dd)
      this.values.append(tile)
    }
  }
}
