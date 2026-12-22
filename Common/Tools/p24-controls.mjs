import { build } from 'vite'
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  for (const [entry, name] of [
    ['Common/GameSdk/src/device.ts', 'Device'],
    ['Common/Contracts/src/manifest/v1/manifest.ts', 'Rules'],
  ]) {
    const result = await build({
      configFile: false,
      logLevel: 'error',
      build: { write: false, lib: { entry, name, formats: ['iife'] } },
    })
    const bundle = Array.isArray(result) ? result[0] : result
    await page.addScriptTag({ content: bundle.output[0].code })
  }
  const checks = await page.evaluate(async () => {
    const legacy = {
      version: 1,
      id: 'old',
      title: '标题',
      hint: '提示',
      genre: '街机',
      takeover: 'fresh',
      accent: '#ffeedd',
    }
    const translated = { ...legacy, locales: { en: { title: 'Sky', hint: 'Play' } } }
    const device = window.Device.createDevice(
      () => {},
      () => true,
    )
    const client = device.client
    const context = {
      language: 'en',
      inputs: ['tap', 'motion'],
      gamepad: false,
      solo: true,
      offline: true,
      supported: true,
      orientation: 'portrait',
    }
    device.configure(context, true)
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
    Object.defineProperty(window, 'DeviceOrientationEvent', {
      value: { requestPermission: async () => 'denied' },
    })
    const refused = await client.tilt(() => {
      throw Error('no samples expected')
    })
    const paused = client.setPaused(true) && client.paused && client.setPaused(false) && !client.paused
    device.configure({ ...context, solo: false }, true)
    const rules = window.Rules
    return {
      oldManifest: rules.isManifest(legacy),
      translation: rules.localizeGame(translated, 'en-GB').title === 'Sky',
      fallback: rules.localizeGame(translated, 'zh-CN').title === '标题',
      declined: client.capabilities.motion && !refused && client.capabilities.tap,
      portraitHint: client.display.rotated,
      reducedMotion: client.display.reducedMotion,
      paused,
      roomNoPause: !client.setPaused(true),
    }
  })
  console.log(checks)
  assert.ok(Object.values(checks).every(Boolean))
} finally {
  await browser.close()
}
