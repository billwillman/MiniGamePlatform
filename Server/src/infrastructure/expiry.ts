type Connection = { query(text: string): Promise<{ affectedRows?: number; rowCount?: number | null }> }
// Drain busy challenge windows in short transactions, leaving room for interactive work.
export async function pruneChallenges(db: Connection) {
  const result = await db.query(`DELETE FROM challenge_attempts WHERE id IN (
 SELECT id FROM challenge_attempts WHERE expires<=now()
 ORDER BY expires LIMIT 500 FOR UPDATE SKIP LOCKED)`)
  return (result.rowCount ?? result.affectedRows) === 500
}
export function pruneExpired(db: Connection, withChallenge = false, shared = false) {
  let busy = false
  async function sweep() {
    if (busy) return
    busy = true
    try {
      for (const [table, key] of [
        ['login_challenges', 'id'],
        ['feed_pages', 'id'],
        ['player_sessions', 'digest'],
        ...(shared ? [['preview_grants', 'digest']] : []),
        ...(shared && import.meta.env.VITE_P50 === '1' ? [['playing_now', 'owner']] : []),
      ]) {
        await db.query(
          'DELETE FROM ' +
            table +
            ' WHERE ' +
            key +
            ' IN (SELECT ' +
            key +
            ' FROM ' +
            table +
            ' WHERE expires<=now() ORDER BY expires LIMIT 500 FOR UPDATE SKIP LOCKED)',
        )
      }
      if (shared && import.meta.env.VITE_NEXT === '1')
        await db.query(
          "DELETE FROM player_quality WHERE nonce IN (SELECT nonce FROM player_quality WHERE created<now()-interval '7 days' LIMIT 2000 FOR UPDATE SKIP LOCKED)",
        )
      if (shared) await db.query("DELETE FROM mail_budget WHERE minute<now()-interval '1 hour'")
    } catch {
      console.error('Expired record cleanup will retry')
    } finally {
      busy = false
    }
  }
  const timer = setInterval(sweep, 60000)
  timer.unref()
  let next: NodeJS.Timeout | undefined
  async function drain() {
    let more = false
    try {
      more = await pruneChallenges(db)
    } catch {
      console.error('Challenge cleanup will retry')
    }
    if (next) next = setTimeout(drain, more ? 1000 : 60000).unref()
  }
  if (withChallenge) next = setTimeout(drain, 60000).unref()
  return () => {
    clearInterval(timer)
    clearTimeout(next)
    next = undefined
  }
}
