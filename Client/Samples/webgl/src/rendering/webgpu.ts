/// <reference types="@webgpu/types" />
import type { RendererFactory } from '@mini/game-sdk'
import code from './road.wgsl?raw'

export const webgpu: RendererFactory = async (canvas, lost, signal) => {
  const gpu = navigator.gpu
  if (!gpu || !isSecureContext) throw Error('WebGPU unavailable')
  const adapter = await gpu.requestAdapter()
  if (!adapter || signal.aborted) throw Error('No adapter')
  const device = await adapter.requestDevice()
  let context: GPUCanvasContext | null = null,
    buffer: GPUBuffer | undefined
  let released = false
  function dispose() {
    if (released) return
    released = true
    signal.removeEventListener('abort', dispose)
    device.removeEventListener('uncapturederror', lost)
    context?.unconfigure()
    buffer?.destroy()
    device.destroy()
  }
  try {
    if (signal.aborted) throw Error('Stale device')
    signal.addEventListener('abort', dispose, { once: true })
    device.lost.then(() => {
      if (!released) lost()
    })
    device.addEventListener('uncapturederror', lost)
    context = canvas.getContext('webgpu')
    if (!context) throw Error('Canvas unavailable')
    const format = gpu.getPreferredCanvasFormat()
    context.configure({ device, format, alphaMode: 'opaque' })
    const module = device.createShaderModule({ code })
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format }] },
    })
    if (signal.aborted) throw Error('Stale pipeline')
    const values = new Float32Array(4)
    buffer = device.createBuffer({
      size: values.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    const uniforms = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer } }],
    })
    return {
      draw(w, h, t) {
        values[0] = w
        values[1] = h
        values[2] = t
        device.queue.writeBuffer(buffer!, 0, values)
        const encoder = device.createCommandEncoder()
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: context!.getCurrentTexture().createView(),
              loadOp: 'clear',
              storeOp: 'store',
              clearValue: [0, 0, 0, 1],
            },
          ],
        })
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, uniforms)
        pass.draw(3)
        pass.end()
        device.queue.submit([encoder.finish()])
      },
      dispose,
    }
  } catch (error) {
    dispose()
    throw error
  }
}
