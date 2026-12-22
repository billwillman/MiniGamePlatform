// Use only with the disposable database and loopback HTTP mapping created by ip.mjs.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import pg from 'pg'

export async function verifyPasswords({ browser, page, player, creator, env, entry }) {
  const desktop = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'zh-CN' })
  const password = randomBytes(18).toString('hex')
  const email = 'player@example.test'
  const fields = { email, password }
  const base = '/api/v1/player/'
  const database = new pg.Client({ connectionString: env.P9_DATABASE_URL })
  await database.connect()
  const me = (tab) => tab.evaluate(async (url) => (await fetch(url)).json(), base + 'me')
  async function post(tab, action, body, expected) {
    const status = await tab.evaluate(
      async ({ url, body }) =>
        (
          await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
        ).status,
      { url: base + action, body },
    )
    assert.equal(status, expected, action + ' expected ' + expected + ', got ' + status)
  }
  async function form(tab, action, address, secret, expected = 200) {
    const card = tab.locator('form').filter({ has: tab.locator('input[type=password]') })
    if (action === 'register') await card.getByText('注册内测账号').click()
    if (action !== 'setup') await card.locator('input[type=email]').fill(address)
    else assert.equal(await card.locator('input[type=email]').inputValue(), address)
    await card.locator('input[type=password]').first().fill(secret)
    if (action !== 'login') await card.locator('input[type=password]').last().fill(secret)
    assert.equal(await card.getByText('获取验证码').count(), 0)
    assert.ok(
      await card.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    )
    const response = tab.waitForResponse((r) => r.url().endsWith(base + action))
    await card.locator('button[type=submit]').click()
    const res = await response
    assert.equal(res.status(), expected, action)
    if (expected !== 200) {
      assert.equal(await res.headerValue('set-cookie'), null)
      await card.getByRole('alert').waitFor()
      return
    }
    await card.waitFor({ state: 'detached' })
  }
  try {
    await desktop.goto(player)
    await desktop.locator('#account').click()
    await form(desktop, 'register', email, password)
    await desktop.getByLabel('我的账号').waitFor()
    const id = (await me(desktop)).player.id
    await post(page, 'code', { email }, 404)
    await post(page, 'setup', fields, 401)
    await post(page, 'register', { ...fields, email: 'AdMiN@example.test' }, 400)
    await post(page, 'register', { ...fields, email: 'ＡＤＭＩＮ@example.test' }, 400)
    await post(page, 'register', { ...fields, email: 'other@example.test', password: 'short' }, 400)
    await post(page, 'register', fields, 409)
    await post(page, 'login', { ...fields, password: password + 'x' }, 401)
    assert.equal((await me(page)).player, null)
    await page.locator('#account').click()
    await form(page, 'login', email.toUpperCase(), password)
    await page.getByLabel('我的账号').waitFor()
    assert.equal((await me(page)).player.id, id)
    for (const name of ['admin', 'ADMIN', 'ＡＤＭＩＮ', 'ad\u200bmin']) {
      await post(page, 'profile', { name, bio: '', avatar: 'star' }, 400)
    }
    assert.equal((await me(desktop)).player.id, id)
    await post(desktop, 'logout', {}, 200)
    assert.equal((await me(desktop)).player, null)
    assert.equal((await me(page)).player.id, id)
    console.log(
      'PASS desktop registration, phone login, independent logout and HTTP code route disabled',
    )

    await page.goto(creator)
    assert.equal((await me(page)).player, null)
    await page.getByRole('heading', { name: '创作者登录' }).waitFor()
    await page.screenshot({ path: 'test-results/access/creator-signin.png' })
    assert.equal(await page.getByText('注册内测账号').count(), 0)
    await post(page, 'register', fields, 404)
    await post(page, 'setup', fields, 404)
    await post(page, 'creator/apply', { reason: '错误站点' }, 404)
    await form(page, 'login', email, password, 403)
    await page.getByText('请先在玩家站申请成为创作者', { exact: true }).waitFor()
    assert.equal((await me(page)).player, null)
    await page.goto(player)
    assert.equal((await me(page)).player.id, id)
    const rows = await database.query('SELECT salt,derived FROM staging_passwords WHERE owner=$1', [id])
    assert.equal(rows.rows.length, 1)
    assert.equal(rows.rows[0].salt.length, 32)
    assert.equal(rows.rows[0].derived.length, 64)
    console.log('PASS creator site has no registration, setup, application or unapproved login')

    // Simulate a previously signed-in staging account with no password yet.
    const legacy = { email: 'legacy@example.test', password: randomBytes(16).toString('hex') }
    await post(desktop, 'register', legacy, 200)
    const previous = (await me(desktop)).player.id
    await database.query('DELETE FROM staging_passwords WHERE owner=$1', [previous])
    await post(desktop, 'register', legacy, 409)
    assert.equal((await me(desktop)).needsTestPassword, true)
    await desktop.reload()
    await desktop.locator('#account').click()
    await form(desktop, 'setup', legacy.email, legacy.password)
    await desktop.getByLabel('我的账号').waitFor()
    assert.equal((await me(desktop)).player.id, previous)
    assert.equal((await me(desktop)).needsTestPassword, false)
    const updated = randomBytes(16).toString('hex')
    execFileSync(process.execPath, [entry, '--reset-test-password'], {
      env,
      windowsHide: true,
      input: legacy.email + '\n' + updated + '\n',
    })
    assert.equal((await me(desktop)).player, null)
    await post(desktop, 'login', { email: legacy.email, password: updated }, 200)
    assert.equal((await me(desktop)).player.id, previous)
    console.log('PASS old account preserved through setup and console reset, old session revoked')
    return {
      id,
      async signIn(expected = 200) {
        await form(page, 'login', email, password, expected)
        const identity = await me(page)
        if (expected === 200) {
          assert.equal(identity.player.id, id)
          await page.getByText('我的作品', { exact: true }).waitFor()
        } else assert.equal(identity.player, null)
      },
    }
  } finally {
    await database.end()
    await desktop.close()
  }
}
