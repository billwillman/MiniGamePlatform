BEGIN;
CREATE TABLE player_profiles(
 owner text PRIMARY KEY REFERENCES players(id),
 avatar text NOT NULL DEFAULT '', bio text NOT NULL DEFAULT ''
);
CREATE TABLE creator_profiles(
 owner text PRIMARY KEY REFERENCES players(id),
 status text NOT NULL CHECK(status IN ('pending','active','suspended','rejected')),
 reason text NOT NULL, revision integer NOT NULL DEFAULT 1, updated timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX creator_queue ON creator_profiles(status,updated,owner);
CREATE TABLE game_owners(
 game text PRIMARY KEY REFERENCES games(id),
 owner text REFERENCES players(id)
);
INSERT INTO game_owners(game) SELECT id FROM games;
CREATE INDEX creations ON game_owners(owner,game) WHERE owner IS NOT NULL;
CREATE TABLE creator_audit(
 owner text NOT NULL REFERENCES players(id), revision integer NOT NULL, actor text NOT NULL,
 status text NOT NULL, recorded timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner,revision)
);
COMMIT;
