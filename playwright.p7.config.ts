import { defineConfig } from '@playwright/test'
import base from './playwright.p6.config'
export default defineConfig({
  ...base,
  projects: [{ name: 'p7' }],
  testIgnore: ['**/p8-*.spec.ts'],
  outputDir: 'test-results/p7',
})
