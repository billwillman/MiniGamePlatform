BEGIN;
CREATE TABLE studio_agreements(
 owner text NOT NULL REFERENCES players(id), version text NOT NULL, accepted timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner,version)
);
CREATE TABLE creator_playtests(
 code_hash text PRIMARY KEY, game text NOT NULL, snapshot text NOT NULL, owner text NOT NULL REFERENCES players(id),
 created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL, revoked boolean NOT NULL DEFAULT false,
 FOREIGN KEY(game,snapshot) REFERENCES versions(game,snapshot)
);
CREATE UNIQUE INDEX active_playtest ON creator_playtests(snapshot) WHERE NOT revoked;
CREATE INDEX expired_playtests ON creator_playtests(expires);
CREATE INDEX snapshot_playtests ON creator_playtests(snapshot,owner,created DESC);
CREATE TABLE playtest_feedback(
 code_hash text NOT NULL REFERENCES creator_playtests(code_hash) ON DELETE CASCADE, ticket text NOT NULL, note text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(code_hash,ticket)
);
-- At most one file per orientation and game. The channel pointer and approval are checked on every read.
CREATE TABLE studio_video(
 game text NOT NULL,snapshot text NOT NULL, slot text NOT NULL CHECK(slot IN ('wide','tall')),
 clip text NOT NULL UNIQUE, mime text NOT NULL, payload bytea NOT NULL CHECK(octet_length(payload)<=4194304),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','returned')),
 note text NOT NULL DEFAULT '', updated timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(game,slot), FOREIGN KEY(game,snapshot) REFERENCES versions(game,snapshot)
);
CREATE INDEX pending_clips ON studio_video(updated) WHERE status='pending';
CREATE TABLE quality_edits(
 id bigserial PRIMARY KEY,game text NOT NULL REFERENCES games(id),actor text NOT NULL,
 rating integer CHECK(rating BETWEEN 0 AND 100),reason text NOT NULL,created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX latest_quality ON quality_edits(game,id DESC);
CREATE TABLE discovery_samples(
 id text PRIMARY KEY, owner text NOT NULL REFERENCES players(id), lang text NOT NULL, matched text REFERENCES games(id),
 total int NOT NULL, opened boolean NOT NULL DEFAULT false, created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX discovery_recent ON discovery_samples(created DESC);
CREATE INDEX discovery_by_player ON discovery_samples(owner,created DESC);
CREATE INDEX discovery_by_language ON discovery_samples(lang,created DESC);
CREATE TABLE feed_assignment(
 owner text PRIMARY KEY REFERENCES players(id),variant text NOT NULL CHECK(variant IN ('A','B')),
 first_game text NOT NULL REFERENCES games(id),created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feed_experiment ON feed_assignment(created DESC);
COMMIT;
