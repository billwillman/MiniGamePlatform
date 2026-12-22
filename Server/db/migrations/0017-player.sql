BEGIN;
CREATE INDEX IF NOT EXISTS players_name_search ON players USING gin(lower(name) gin_trgm_ops);
CREATE TABLE IF NOT EXISTS community_opens (
 game text NOT NULL, snapshot text NOT NULL, actor text REFERENCES players(id),
 nonce uuid NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(snapshot,nonce), FOREIGN KEY(game,snapshot) REFERENCES versions(game,snapshot)
);
CREATE INDEX IF NOT EXISTS open_history ON community_opens(actor,created DESC) WHERE actor IS NOT NULL;
CREATE TABLE IF NOT EXISTS community_likes (
 snapshot text NOT NULL REFERENCES versions(snapshot), actor text NOT NULL REFERENCES players(id),
 PRIMARY KEY(snapshot,actor)
);
CREATE TABLE IF NOT EXISTS community_counts (
 snapshot text NOT NULL REFERENCES versions(snapshot), shard int NOT NULL,
 likes bigint NOT NULL DEFAULT 0, opens bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(snapshot,shard)
);
CREATE TABLE IF NOT EXISTS community_comments (
 id bigserial PRIMARY KEY, snapshot text NOT NULL REFERENCES versions(snapshot),
 actor text NOT NULL REFERENCES players(id), nonce uuid NOT NULL, body text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), hidden boolean NOT NULL DEFAULT false,
 UNIQUE(snapshot,actor,nonce)
);
CREATE INDEX IF NOT EXISTS community_thread ON community_comments(snapshot,id DESC) WHERE NOT hidden;
CREATE TABLE IF NOT EXISTS work_reports (
 id bigserial PRIMARY KEY, snapshot text NOT NULL REFERENCES versions(snapshot),
 channel text NOT NULL CHECK(channel IN ('community','recommended')),
 actor text NOT NULL REFERENCES players(id), comment bigint REFERENCES community_comments(id),
 reason text NOT NULL, created timestamptz NOT NULL DEFAULT now(), decision text, reviewed timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS work_pending ON work_reports(snapshot,actor,coalesce(comment,0)) WHERE decision IS NULL;
CREATE INDEX IF NOT EXISTS work_review ON work_reports(id) WHERE decision IS NULL;
CREATE TABLE IF NOT EXISTS player_quality (
 nonce uuid PRIMARY KEY, device text NOT NULL CHECK (device IN ('mobile','desktop')),
 kind text NOT NULL CHECK (kind IN ('first','switch','community')),
 ready boolean NOT NULL, elapsed int NOT NULL CHECK (elapsed BETWEEN 0 AND 120000),
 returning_device boolean NOT NULL, created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quality_day ON player_quality USING brin(created);
COMMIT;
