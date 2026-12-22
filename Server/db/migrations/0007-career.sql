BEGIN;
ALTER TABLE challenge_attempts ADD COLUMN IF NOT EXISTS unlocked jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE TABLE IF NOT EXISTS challenge_totals (
 owner text PRIMARY KEY REFERENCES players(id),
 rounds integer NOT NULL, games integer NOT NULL, halves integer NOT NULL, perfects integer NOT NULL,
 CHECK (rounds >= games AND rounds >= halves AND halves >= perfects AND perfects >= 0 AND games > 0)
);
CREATE TABLE IF NOT EXISTS challenge_games (
 owner text NOT NULL REFERENCES players(id), game text NOT NULL REFERENCES games(id),
 last_snapshot text NOT NULL REFERENCES versions(snapshot), latest integer NOT NULL CHECK (latest >= 0),
 rounds integer NOT NULL CHECK (rounds > 0), played timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(owner, game)
);
CREATE INDEX IF NOT EXISTS challenge_history ON challenge_games(owner,played DESC,game);
COMMIT;
