import { defineConfig } from '@playwright/test'
import base from './playwright.p5.config'
export default defineConfig({
  ...base,
  projects: [{ name: 'p6' }],
  testIgnore: ['**/p8-*.spec.ts', '**/p7-*.spec.ts'],
  outputDir: 'test-results/p6',
})
