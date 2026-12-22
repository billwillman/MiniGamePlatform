import { defineConfig } from '@playwright/test'
const baseURL = 'http://127.0.0.1:5210'
export default defineConfig({
  testDir: '.',
  testMatch: ['Client/Player/tests/**/*.spec.ts', 'Common/**/*.test.ts'],
  testIgnore: ['Client/Player/tests/integration/**'],
  workers: 1,
  reporter: 'list',
  use: {
    baseURL,
    viewport: { width: 1366, height: 768 },
    locale: 'zh-CN',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node Common/Tools/workspace.mjs preview',
    url: baseURL,
    env: { PLAYER_PORT: '5210' },
    timeout: 15000,
  },
})
