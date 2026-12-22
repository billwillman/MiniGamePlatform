BEGIN;
CREATE TABLE IF NOT EXISTS challenge_attempts (
 id text PRIMARY KEY, owner text NOT NULL REFERENCES players(id),
 snapshot text NOT NULL REFERENCES versions(snapshot),
 started timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '30 minutes',
 score integer CHECK (score >= 0)
);
CREATE INDEX IF NOT EXISTS challenge_by_owner ON challenge_attempts(owner,started DESC);
CREATE INDEX IF NOT EXISTS challenge_expiry ON challenge_attempts(expires);
CREATE TABLE IF NOT EXISTS game_bests (
 snapshot text NOT NULL REFERENCES versions(snapshot), owner text NOT NULL REFERENCES players(id),
 score integer NOT NULL CHECK (score >= 0), achieved timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(snapshot,owner)
);
CREATE INDEX IF NOT EXISTS game_top ON game_bests(snapshot,score DESC,achieved,owner);
COMMIT;
