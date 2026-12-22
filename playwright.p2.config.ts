import { defineConfig } from '@playwright/test'
import base from './playwright.p1.config'
export default defineConfig({
  ...base,
  projects: [{ name: 'p2' }],
  testMatch: [
    'Admin/tests/**/*.spec.ts',
    'Server/tests/**/*.spec.ts',
    'Client/Player/tests/integration/**/*.spec.ts',
  ],
  testIgnore: [
    '**/p8-*.spec.ts',
    '**/p7-*.spec.ts',
    '**/p6-*.spec.ts',
    '**/p3-*.spec.ts',
    '**/p4-*.spec.ts',
    '**/p5-*.spec.ts',
  ],
  outputDir: 'test-results/p2',
})
