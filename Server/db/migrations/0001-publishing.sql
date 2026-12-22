BEGIN;
CREATE TABLE IF NOT EXISTS games (
 id text PRIMARY KEY, position serial NOT NULL, revision integer NOT NULL DEFAULT 0, live text
);
CREATE TABLE IF NOT EXISTS versions (
 snapshot text PRIMARY KEY, game text NOT NULL REFERENCES games(id), number integer NOT NULL,
 manifest jsonb NOT NULL, files jsonb NOT NULL, bytes integer NOT NULL, created text NOT NULL,
 approved boolean NOT NULL DEFAULT false, UNIQUE (game, number)
);
CREATE TABLE IF NOT EXISTS changes (
 id serial PRIMARY KEY, game text NOT NULL REFERENCES games(id), revision integer NOT NULL, action text NOT NULL,
 previous text, target text, created text NOT NULL, UNIQUE (game, revision)
);
CREATE TABLE IF NOT EXISTS local_seeds (name text PRIMARY KEY);
COMMIT;
