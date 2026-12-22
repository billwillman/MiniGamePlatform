BEGIN;
-- Existing games stay platform-owned. Only creator uploads get a community channel.
CREATE UNIQUE INDEX IF NOT EXISTS version_pair ON versions(game, snapshot);
CREATE TABLE IF NOT EXISTS game_channels (
  game text PRIMARY KEY REFERENCES game_owners(game),
  community text,
  pending text,
  blocked boolean NOT NULL DEFAULT false,
  FOREIGN KEY (game,community) REFERENCES versions(game,snapshot),
  FOREIGN KEY (game,pending) REFERENCES versions(game,snapshot),
  CHECK (NOT blocked OR (community IS NULL AND pending IS NULL))
);
CREATE INDEX IF NOT EXISTS pending_games ON game_channels(game) WHERE pending IS NOT NULL;
CREATE TABLE IF NOT EXISTS version_details (
  snapshot text PRIMARY KEY REFERENCES versions(snapshot),
  metadata jsonb NOT NULL DEFAULT '{}',
  published boolean NOT NULL DEFAULT false,
  rejection text NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS channel_events (
  game text NOT NULL REFERENCES games(id),
  revision integer NOT NULL,
  actor text NOT NULL,
  action text NOT NULL,
  snapshot text NOT NULL,
  reason text NOT NULL DEFAULT '',
  created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game,revision),
  FOREIGN KEY (game,snapshot) REFERENCES versions(game,snapshot)
);
COMMIT;
