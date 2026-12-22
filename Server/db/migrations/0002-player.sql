BEGIN;
CREATE TABLE IF NOT EXISTS players (
 id text PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL
);
CREATE TABLE IF NOT EXISTS player_sessions (
 digest text PRIMARY KEY, owner text NOT NULL REFERENCES players(id), expires timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS reactions (
 owner text NOT NULL REFERENCES players(id), game text NOT NULL REFERENCES games(id),
 kind text NOT NULL CHECK (kind IN ('like','favorite')), PRIMARY KEY(owner,game,kind)
);
CREATE TABLE IF NOT EXISTS comments (
 id text PRIMARY KEY, game text NOT NULL REFERENCES games(id), author text NOT NULL REFERENCES players(id),
 body text NOT NULL, created timestamptz NOT NULL DEFAULT now(), hidden boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS comments_feed ON comments(game,created DESC);
CREATE TABLE IF NOT EXISTS reports (
 comment text NOT NULL REFERENCES comments(id), owner text NOT NULL REFERENCES players(id), PRIMARY KEY(comment,owner)
);
CREATE TABLE IF NOT EXISTS saves (
 owner text NOT NULL REFERENCES players(id), game text NOT NULL REFERENCES games(id),
 slot text NOT NULL, revision integer NOT NULL, data text, score integer NOT NULL,
 updated timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner,game,slot)
);
CREATE TABLE IF NOT EXISTS pins (game text PRIMARY KEY REFERENCES games(id));
CREATE TABLE IF NOT EXISTS impressions (
 card text NOT NULL, game text NOT NULL REFERENCES games(id),
 kind text NOT NULL CHECK (kind IN ('exposure','swipe','error')),
 created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(card,kind)
);
CREATE TABLE IF NOT EXISTS runs (
 id text PRIMARY KEY, game text NOT NULL REFERENCES games(id), snapshot text NOT NULL REFERENCES versions(snapshot),
 owner text REFERENCES players(id), started timestamptz NOT NULL DEFAULT now(),
 millis integer NOT NULL DEFAULT 0, finished boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS runs_owner_game ON runs(owner,game,started DESC);
CREATE INDEX IF NOT EXISTS runs_game_start ON runs(game,started DESC);
COMMIT;
