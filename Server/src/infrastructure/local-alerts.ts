import type { Pool } from 'pg'

// Local sink only. Transaction rollback returns all selected rows to the pending set.
export function startLocalAlerts(pool: Pool, instance: string) {
  let busy = false,
    rounds = 0
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      await pool.query(
        `WITH batch AS (
      SELECT q.id FROM alert_outbox q JOIN alert_settings a ON a.owner=q.owner
      WHERE q.delivered IS NULL AND a.enabled AND q.created>now()-interval '24 hours'
      ORDER BY q.id LIMIT 32 FOR UPDATE OF q SKIP LOCKED
    ) UPDATE alert_outbox SET delivered=now(),worker=$1 FROM batch WHERE alert_outbox.id=batch.id`,
        [instance],
      )
      if (++rounds % 60 === 0) {
        await pool.query(
          `DELETE FROM peer_pairs WHERE host IN (SELECT host FROM peer_pairs WHERE expires<=now() LIMIT 250 FOR UPDATE SKIP LOCKED)`,
        )
        await pool.query(
          `DELETE FROM peer_limits WHERE owner IN (SELECT owner FROM peer_limits WHERE until_at<=now() LIMIT 250 FOR UPDATE SKIP LOCKED)`,
        )
        await pool.query(
          `DELETE FROM alert_outbox WHERE id IN (SELECT id FROM alert_outbox WHERE created<now()-interval '24 hours' LIMIT 500 FOR UPDATE SKIP LOCKED)`,
        )
      }
    } catch {
      console.warn('Local alert queue will retry')
    } finally {
      busy = false
    }
  }
  const timer = setInterval(tick, 650)
  timer.unref()
  return () => clearInterval(timer)
}
