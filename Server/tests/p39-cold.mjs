import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import pg from 'pg'
import { measureFeed } from './p18-capacity.mjs'
import { temporary } from './p39-cluster.mjs'

// Compare both paths of the same release. Change only the revision of a disposable catalog.
await temporary(5990, async (app) => {
  const file = 'test-results/p39/cold.json'
  await writeFile(file, '{"complete":false}')
  await measureFeed(app, app.origins[0], {})
  const db = new pg.Client({ connectionString: app.pg.url })
  await db.connect()
  async function page() {
    const start = performance.now()
    const r = await fetch(app.origins[0] + '/catalog.json', { signal: AbortSignal.timeout(6000) })
    assert.equal(r.status, 200)
    const body = await r.text()
    return {
      ms: performance.now() - start,
      from: r.headers.get('x-flipplay-page'),
      node: r.headers.get('x-flipplay-instance'),
      body,
    }
  }
  const times = { query: [], shared: [], hit: [] }
  try {
    for (let i = 0; i < 105; i++) {
      await db.query('UPDATE directory_state SET revision=revision+1')
      const query = await page(),
        shared = await page(),
        hit = await page()
      assert(query.body.includes('bench-'))
      assert.equal(query.body, shared.body)
      assert.equal(shared.body, hit.body)
      assert.notEqual(query.node, shared.node)
      assert.equal(query.node, hit.node)
      assert.deepEqual([query.from, shared.from, hit.from], ['query', 'shared-db', 'hit'])
      if (i >= 5) for (const [k, v] of Object.entries({ query, shared, hit })) times[k].push(v.ms)
    }
    assert.equal((await db.query('SELECT count(*)::int AS n FROM catalog_shared')).rows[0].n, 1)
    const results = {}
    for (const [name, list] of Object.entries(times)) {
      list.sort((a, b) => a - b)
      const ms = (i) => Number(list[i].toFixed(3))
      results[name] = { requests: list.length, p50: ms(49), p95: ms(94), p99: ms(98) }
    }
    // A missing unlogged cache table must not stop publication reads.
    await db.query('DROP TABLE catalog_shared')
    await db.query('UPDATE directory_state SET revision=revision+1')
    const a = await page(),
      b = await page()
    assert.equal(a.from, 'query')
    assert.equal(b.from, 'query')
    assert.equal(a.body, b.body)
    console.log('PASS catalog read equivalence and missing-cache fallback', results)
    await writeFile(
      file,
      JSON.stringify(
        {
          complete: true,
          simulated: true,
          fixture: 2048,
          feedReads: 128,
          results,
          missingCacheFallback: true,
        },
        null,
        2,
      ),
    )
  } finally {
    await db.end()
  }
})
