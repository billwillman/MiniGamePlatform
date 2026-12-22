// Local-only smoke test for the script sandbox used by the published samples.
// Run after starting the selected local service. P5 also runs the published racer in a temporary browser profile.
import { chromium } from '@playwright/test'
const port = Number(
  process.argv.includes('--p10')
    ? (process.env.P10_PORT ?? 5300)
    : process.argv.includes('--p9')
      ? (process.env.P9_PORT ?? 5290)
      : process.argv.includes('--p8')
        ? (process.env.P8_PORT ?? 5280)
        : process.argv.includes('--p7')
          ? (process.env.P7_PORT ?? 5270)
          : process.argv.includes('--p6')
            ? (process.env.P6_PORT ?? 5260)
            : process.argv.includes('--p5')
              ? (process.env.P5_PORT ?? 5250)
              : (process.env.P4_PORT ?? 5220),
)
if (!Number.isInteger(port) || port < 1024 || port > 65533) throw Error('Invalid player port')
const probe = async () => {
  const results = { secure: isSecureContext }
  const canvas = () => {
    const c = document.createElement('canvas')
    c.width = c.height = 4
    return c
  }
  const check = (bytes) => (String(bytes) === '0,255,0,255' ? 'pass' : 'pixel mismatch')
  for (const api of ['webgl', 'webgl2']) {
    const gl = canvas().getContext(api)
    if (!gl) {
      results[api] = 'no context'
      continue
    }
    gl.clearColor(0, 1, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    const pixel = new Uint8Array(4)
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    results[api] = check(pixel)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
  if (!navigator.gpu) return { ...results, webgpu: 'no API' }
  let device
  try {
    const adapter = await navigator.gpu.requestAdapter()
    if (!adapter) return { ...results, webgpu: 'no adapter' }
    results.fallback = adapter.info?.isFallbackAdapter
    device = await adapter.requestDevice()
    const ctx = canvas().getContext('webgpu')
    ctx.configure({
      device,
      format: navigator.gpu.getPreferredCanvasFormat(),
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    })
    const enc = device.createCommandEncoder()
    const texture = ctx.getCurrentTexture()
    const pass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: texture.createView(),
          clearValue: { r: 0, g: 1, b: 0, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    })
    pass.end()
    const buf = device.createBuffer({
      size: 256,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    })
    enc.copyTextureToBuffer({ texture }, { buffer: buf, bytesPerRow: 256 }, [1, 1])
    device.queue.submit([enc.finish()])
    await buf.mapAsync(GPUMapMode.READ)
    results.webgpu = check(new Uint8Array(buf.getMappedRange(), 0, 4))
    buf.unmap()
    buf.destroy()
    ctx.unconfigure()
  } catch (e) {
    results.webgpu = e.message
  } finally {
    device?.destroy()
  }
  return results
}
async function race(page, available) {
  await page.addInitScript(() => {
    if (!globalThis.GPUAdapter) return
    const request = GPUAdapter.prototype.requestDevice
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await request.apply(this, args)
      globalThis.testDevice = device
      return device
    }
  })
  let starts = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/webgl/runs')) starts++
  })
  await page.goto('http://127.0.0.1:' + port + '/?game=webgl')
  const stage = page.locator('#stage')
  await page.locator('#stage[data-renderer]').waitFor({ timeout: 10000 })
  const frame = page.frames().find((f) => f.url().includes('/games/webgl/'))
  const order = ['webgpu', 'webgl2', 'webgl', 'canvas2d']
  const expected = order.filter((k) => k === 'canvas2d' || available[k] === 'pass')
  const path = []
  await page.locator('#play').click()
  for (const id of expected) {
    await page.locator('#stage[data-state=play][data-renderer=' + id + ']').waitFor({ timeout: 6000 })
    await frame.locator('canvas[data-renderer=' + id + ']').waitFor({ timeout: 3000 })
    path.push(id)
    await page.waitForTimeout(350)
    if (id === 'canvas2d') break
    await frame.evaluate((id) => {
      if (id === 'webgpu') globalThis.testDevice.destroy()
      else
        document.querySelector('canvas').getContext(id).getExtension('WEBGL_lose_context').loseContext()
    }, id)
  }
  if (starts !== 1 || frame.isDetached() || (await stage.getAttribute('data-state')) !== 'play')
    throw Error('Race interrupted')
  return { path, starts }
}
let completed = 0
for (const channel of [undefined, 'chrome', 'msedge']) {
  const name = channel ?? 'chromium'
  let browser
  try {
    browser = await chromium.launch({ channel })
    const page = await browser.newPage()
    await page.goto('http://127.0.0.1:' + port + '/?game=canvas-2d')
    await page.locator('#stage[data-state=demo]').waitFor({ timeout: 10000 })
    const frame = page
      .frames()
      .find((f) => f.url().startsWith('http://127.0.0.1:' + (port + 2) + '/games/canvas-2d/'))
    if (!frame) throw Error('Publish the canvas-2d sample first')
    const available = await frame.evaluate(probe)
    console.log(name, browser.version(), available)
    if (
      process.argv.includes('--p10') ||
      process.argv.includes('--p9') ||
      process.argv.includes('--p8') ||
      process.argv.includes('--p7') ||
      process.argv.includes('--p5') ||
      process.argv.includes('--p6')
    )
      console.log(name, await race(page, available))
    completed++
  } catch (e) {
    if (browser) process.exitCode = 1
    console.warn(name, e.message.split('\n')[0])
  } finally {
    await browser?.close()
  }
}
if (!completed) process.exitCode = 1
