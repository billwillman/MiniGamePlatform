import { chromium, webkit } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { temporary } from './p39-cluster.mjs'
const out = 'test-results/p50/devices'
await mkdir(out, { recursive: true })
const results = []
await temporary(
  6590,
  async (app) => {
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch()
      try {
        const ctx = await browser.newContext({
          viewport: { width: 320, height: 568 },
          hasTouch: true,
          isMobile: true,
        })
        const errors = []
        const a = await ctx.newPage(),
          b = await ctx.newPage()
        const both = [a, b]
        for (const page of both) {
          page.setDefaultTimeout(4000)
          page.on('pageerror', (error) => errors.push(error.message))
          await page.goto(app.origins[0] + '/?deviceLab=1')
          await page.waitForSelector('#allow')
          assert(await page.isDisabled('#pair'))
          assert(await page.isDisabled('#push'))
          await page.check('#allow')
        }
        const state = (page, label) =>
          page.waitForFunction(
            (label) => document.querySelector('#status').textContent.includes(label),
            label,
          )
        const connect = async (kind) => {
          for (const page of both) {
            await page.selectOption('#kind', kind)
            await page.fill('#code', '823704')
            await page.tap('#pair')
          }
          await Promise.all(both.map((p) => state(p, '请在两端确认')))
          await a.tap('#confirm')
          assert(await a.isDisabled('#send'))
          await b.tap('#confirm')
          await Promise.all(both.map((p) => state(p, '已连接')))
        }
        await connect('ble')
        await a.tap('#send')
        await state(b, '收到动作 1')
        const inbox = async (n) =>
          assert.equal(await b.textContent('#inbox'), '收到好友消息 ' + n + ' 条')
        await b.check('[data-topic=friend]')
        await b.tap('#push')
        await b.tap('#repeat')
        await inbox(1)
        await b.uncheck('[data-topic=friend]')
        await b.tap('#push')
        await inbox(1)
        await b.check('[data-topic=friend]')
        await b.tap('#push')
        await inbox(2)
        const capture = async (label) => {
          assert(
            await b.evaluate(
              () =>
                document.documentElement.scrollWidth <= innerWidth &&
                [...document.querySelectorAll('section')].every(
                  (el) => el.clientWidth > innerWidth * 0.36 && el.scrollWidth === el.clientWidth,
                ) &&
                document.querySelector('p').clientHeight <= 125,
            ),
          )
          await b.screenshot({ fullPage: true, path: out + '/' + engine.name() + '-' + label + '.png' })
        }
        await capture('portrait')
        await a.uncheck('#allow')
        await state(b, '未连接')
        await a.check('#allow')
        await connect('lan')
        await b.setViewportSize({ width: 844, height: 390 })
        await capture('landscape')
        await b.tap('#swap')
        await inbox(0)
        assert(!(await b.isChecked('[data-topic=friend]')))
        await state(a, '未连接')
        await b.check('#allow')
        await connect('lan')
        await b.evaluate(() => {
          Object.defineProperty(document, 'hidden', { value: true, configurable: true })
          document.dispatchEvent(new Event('visibilitychange'))
        })
        await state(a, '未连接')
        assert.deepEqual(errors, [])
        results.push({
          engine: engine.name(),
          version: browser.version(),
          localSimulation: true,
          transports: ['ble', 'lan'],
          confirmation: true,
          deny: true,
          unsubscribed: true,
          deduplicated: true,
          accountReset: true,
          simulatedVisibility: true,
        })
        console.log(engine.name(), 'P49 local OK')
      } finally {
        await browser.close()
      }
    }
  },
  { p50: true },
)
await writeFile(out + '/results.json', JSON.stringify(results, null, 2))
