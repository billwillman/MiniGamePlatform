import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: '.',
  testMatch: ['Admin/tests/**/*.spec.ts', 'Server/tests/publishing.spec.ts'],
  workers: 1,
  reporter: 'list',
  timeout: 45000,
  outputDir: 'test-results/p1',
  use: {
    locale: 'zh-CN',
    viewport: { width: 1366, height: 768 },
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
    screenshot: 'only-on-failure',
  },
})
