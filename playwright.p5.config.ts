import { defineConfig } from '@playwright/test'
import base from './playwright.p4.config'
export default defineConfig({
  ...base,
  projects: [{ name: 'p5' }],
  testIgnore: ['**/p8-*.spec.ts', '**/p7-*.spec.ts', '**/p6-*.spec.ts'],
  outputDir: 'test-results/p5',
})
