import { defineConfig } from '@playwright/test'
import base from './playwright.p7.config'
export default defineConfig({
  ...base,
  projects: [{ name: 'p8' }],
  testIgnore: [],
  outputDir: 'test-results/p8',
})
