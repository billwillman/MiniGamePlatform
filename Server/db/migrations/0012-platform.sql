BEGIN;
-- Snapshot-local board rules are immutable. Store a signed sort key so either
-- direction can use one ordered index without reversing the tie-breakers.
CREATE TABLE IF NOT EXISTS sdk_bests (
 snapshot text NOT NULL REFERENCES versions(snapshot),
 owner text NOT NULL REFERENCES players(id), board text NOT NULL,
 score integer NOT NULL CHECK (score >= 0),
 priority integer NOT NULL CHECK (priority IN (score, -score)),
 achieved timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (snapshot, owner, board)
);
CREATE INDEX IF NOT EXISTS sdk_top ON sdk_bests(snapshot, board, priority, achieved, owner);
CREATE TABLE IF NOT EXISTS sdk_level_results (
 run text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
 level text NOT NULL, passed boolean NOT NULL,
 duration integer NOT NULL CHECK (duration BETWEEN 1 AND 86400000),
 PRIMARY KEY(run, level)
);
CREATE TABLE IF NOT EXISTS sdk_levels (
 snapshot text NOT NULL REFERENCES versions(snapshot),
 owner text NOT NULL REFERENCES players(id), level text NOT NULL,
 attempts bigint NOT NULL, clears bigint NOT NULL, best_ms integer,
 PRIMARY KEY(snapshot, owner, level)
);
CREATE TABLE IF NOT EXISTS sdk_level_counts (
 snapshot text NOT NULL REFERENCES versions(snapshot), level text NOT NULL,
 shard smallint NOT NULL, attempts bigint NOT NULL, clears bigint NOT NULL,
 PRIMARY KEY(snapshot, level, shard)
);
CREATE TABLE IF NOT EXISTS sdk_write_limits (
 owner text PRIMARY KEY REFERENCES players(id),
 started timestamptz NOT NULL, writes integer NOT NULL
);
COMMIT;
