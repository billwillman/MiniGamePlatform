import type { Pool } from 'pg'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { digest } from '../modules/publishing/archive'

// Run only from the migration job, over a direct connection. Track applied SQL by content.
export async function migrate(pool: Pool, dir: string, initialize?: () => Promise<void>) {
  const client = await pool.connect()
  try {
    await client.query('SELECT pg_advisory_lock(90800)')
    await client.query(
      'CREATE TABLE IF NOT EXISTS platform_migrations (name text PRIMARY KEY, digest text NOT NULL, applied timestamptz DEFAULT now())',
    )
    const files = (await readdir(dir)).filter((n) => /^\d{4}-[\w-]+\.sql$/.test(n)).sort()
    for (const name of files) {
      const sql = (await readFile(join(dir, name), 'utf8')).replaceAll('\r\n', '\n').trim()
      const hash = digest(sql)
      const current = await client.query('SELECT digest FROM platform_migrations WHERE name=$1', [name])
      if (current.rows.length) {
        if (current.rows[0].digest !== hash) throw Error('Migration changed: ' + name)
        continue
      }
      if (!sql.startsWith('BEGIN;') || !sql.endsWith('COMMIT;'))
        throw Error('Expected transactional migration ' + name)
      await client.query(sql.slice(0, -7))
      await client.query('INSERT INTO platform_migrations(name,digest) VALUES($1,$2)', [name, hash])
      await client.query('COMMIT')
    }
    await initialize?.()
  } finally {
    // Destroy the dedicated session to release the advisory lock even on failed DDL.
    client.release(true)
  }
}
export async function checkSchema(pool: Pool) {
  const result = await pool.query("SELECT 1 FROM platform_migrations WHERE name='0008-staging.sql'")
  if (!result.rows.length) throw Error('Apply migrations before starting P9')
}
