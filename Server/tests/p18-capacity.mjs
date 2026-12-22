import assert from 'node:assert/strict'
import pg from 'pg'

// Synthetic metadata only. The caller owns a disposable cluster, never the interactive database.
export async function measureFeed(cluster, player, actor) {
  const client = new pg.Client({ connectionString: cluster.pg.url })
  await client.connect()
  try {
    await client.query(`
   BEGIN;
   INSERT INTO games(id) SELECT 'bench-'||n FROM generate_series(1,2048) n;
   INSERT INTO versions(snapshot,game,number,manifest,files,bytes,created,approved)
     SELECT lpad(to_hex(n),64,'0'),'bench-'||n,1, jsonb_build_object('version',1,'id','bench-'||n,
       'genre',CASE WHEN n%32=0 THEN '音乐节奏' ELSE '休闲街机' END, 'title','本地压测 '||n),
       '{}'::jsonb,1024,now()::text,true FROM generate_series(1,2048) n;
   UPDATE games g SET live=v.snapshot FROM versions v WHERE v.game=g.id AND g.id LIKE 'bench-%';
   INSERT INTO daily_plays SELECT (now() AT TIME ZONE 'UTC')::date, 'bench-'||n,0,n%80 FROM generate_series(1,2048)n;
   ANALYZE games; ANALYZE versions; ANALYZE directory_cards; COMMIT;`)
  } finally {
    await client.end()
  }
  // Restart each API, losing in-memory signals. Both instances must read the same DB catalog.
  for (const i of [0, 1]) {
    await cluster.shutdown(cluster.nodes[i])
    await cluster.start(i)
  }
  const times = [],
    workers = new Set()
  const run = async () => {
    const start = performance.now()
    const response = await fetch(player + '/api/v1/player/feed?limit=24&head=1', {
      headers: actor,
      signal: AbortSignal.timeout(6000),
    })
    assert.equal(response.status, 200)
    workers.add(response.headers.get('x-flipplay-instance'))
    const { ids } = await response.json()
    assert.equal(new Set(ids).size, 24)
    assert.ok(ids.some((v) => v.startsWith('bench-')))
    times.push(performance.now() - start)
  }
  for (let i = 0; i < 8; i++) await Promise.all(Array.from({ length: 16 }, run))
  assert.equal(workers.size, 2)
  times.sort((a, b) => a - b)
  console.log(
    'PASS P18 2048 synthetic games, two cold workers, 16 concurrent, 128 reads, 0 failures',
    JSON.stringify({
      p95: Math.round(times[121]),
      p99: Math.round(times[126]),
      max: Math.round(times.at(-1)),
    }),
  )
}
