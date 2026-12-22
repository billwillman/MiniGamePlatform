import { defineConfig } from '@playwright/test'
import base from './playwright.p2.config'
export default defineConfig({
  ...base,
  projects: [{ name: 'p3' }],
  testIgnore: [
    '**/p8-*.spec.ts',
    '**/p7-*.spec.ts',
    '**/p6-*.spec.ts',
    '**/p4-*.spec.ts',
    '**/p5-*.spec.ts',
  ],
  outputDir: 'test-results/p3',
})
