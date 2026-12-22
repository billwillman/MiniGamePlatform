BEGIN;

CREATE TABLE follows (
  owner text NOT NULL REFERENCES players(id),
  target text NOT NULL REFERENCES players(id),
  seq bigserial NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, target),
  CHECK (owner <> target)
);
CREATE INDEX following_page ON follows (owner, seq DESC);
CREATE INDEX followers_page ON follows (target, seq DESC);
CREATE TABLE blocks (
  owner text NOT NULL REFERENCES players(id),
  target text NOT NULL REFERENCES players(id),
  seq bigserial NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, target),
  CHECK (owner <> target)
);
CREATE INDEX blocks_page ON blocks (owner, seq DESC);

-- Each edge contributes to two counters, distributed by counterpart.
CREATE TABLE follow_counts (
  player text NOT NULL REFERENCES players(id),
  incoming boolean NOT NULL,
  shard smallint NOT NULL,
  total bigint NOT NULL,
  PRIMARY KEY(player, incoming, shard)
);
CREATE FUNCTION count_follow() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  a text := coalesce(NEW.owner, OLD.owner);
  b text := coalesce(NEW.target, OLD.target);
  delta integer := CASE WHEN TG_OP='INSERT' THEN 1 ELSE -1 END;
BEGIN
  INSERT INTO follow_counts(player,incoming,shard,total) VALUES
    (a,false,hashtext(b)&31,delta),(b,true,hashtext(a)&31,delta)
  ON CONFLICT(player,incoming,shard) DO UPDATE SET total=follow_counts.total+excluded.total;
  RETURN NULL;
END
$$;
CREATE TRIGGER follow_count AFTER INSERT OR DELETE ON follows
  FOR EACH ROW EXECUTE FUNCTION count_follow();

ALTER TABLE comments ADD COLUMN parent text REFERENCES comments(id),
  ADD COLUMN request text;
CREATE UNIQUE INDEX comment_retry ON comments(author, request) WHERE request IS NOT NULL;
CREATE INDEX visible_comment_page ON comments(game,created DESC,id DESC) WHERE NOT hidden;

CREATE TABLE social_notices (
  id bigserial PRIMARY KEY,
  recipient text NOT NULL REFERENCES players(id),
  actor text NOT NULL REFERENCES players(id),
  kind text NOT NULL CHECK (kind IN ('follow','comment','reply','like')),
  game text REFERENCES games(id),
  comment text REFERENCES comments(id),
  unread boolean NOT NULL DEFAULT true,
  created timestamptz NOT NULL DEFAULT now(),
  CHECK (recipient <> actor)
);
CREATE INDEX inbox_page ON social_notices(recipient,id DESC);
CREATE INDEX inbox_unread ON social_notices(recipient,id DESC) WHERE unread;
CREATE UNIQUE INDEX follow_notice ON social_notices(recipient,actor) WHERE kind='follow';
CREATE UNIQUE INDEX like_notice ON social_notices(recipient,actor,game) WHERE kind='like';

CREATE TABLE player_reports (
  id bigserial PRIMARY KEY,
  owner text NOT NULL REFERENCES players(id),
  target text NOT NULL REFERENCES players(id),
  reason text NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  hidden boolean,
  reviewed timestamptz,
  CHECK (owner <> target)
);
CREATE UNIQUE INDEX open_report ON player_reports(owner,target) WHERE hidden IS NULL;
CREATE INDEX reports_pending ON player_reports(id) WHERE hidden IS NULL;
CREATE UNIQUE INDEX restricted_player ON player_reports(target) WHERE hidden IS TRUE;
CREATE INDEX reports_hidden ON player_reports(id DESC) WHERE hidden IS TRUE;

-- Narrow index shared by discovery and public profiles. The two channels may
-- refer to different releases of the same game. Never index a draft.
CREATE TABLE discovery_cards (
  channel text NOT NULL CHECK(channel IN ('recommended','community')),
  game text NOT NULL REFERENCES games(id),
  snapshot text NOT NULL,
  position integer NOT NULL,
  genre text NOT NULL,
  searchable text NOT NULL,
  PRIMARY KEY(channel,game),
  FOREIGN KEY(game,snapshot) REFERENCES versions(game,snapshot)
);
CREATE INDEX discovery_page ON discovery_cards(channel,position DESC);
CREATE INDEX discovery_genre ON discovery_cards(channel,genre,position DESC);
CREATE INDEX discovery_search ON discovery_cards USING gin(searchable gin_trgm_ops);
CREATE FUNCTION sync_discovery() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source text := TG_ARGV[0];
  key text;
  release text;
BEGIN
  IF source='recommended' THEN
    key := NEW.id;
    release := NEW.live;
  ELSE
    key := coalesce(NEW.game, OLD.game);
    IF TG_OP<>'DELETE' AND NOT NEW.blocked THEN release := NEW.community; END IF;
  END IF;
  DELETE FROM discovery_cards WHERE channel=source AND game=key;
  IF release IS NOT NULL THEN
    INSERT INTO discovery_cards(channel,game,snapshot,position,genre,searchable)
    SELECT source,g.id,v.snapshot,g.position,trim(v.manifest->>'genre'),directory_label(g.id,v.manifest)
    FROM games g JOIN versions v ON v.game=g.id WHERE g.id=key AND v.snapshot=release;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER recommended_discovery AFTER INSERT OR UPDATE OF live ON games
  FOR EACH ROW EXECUTE FUNCTION sync_discovery('recommended');
CREATE TRIGGER community_discovery AFTER INSERT OR UPDATE OF community,blocked OR DELETE ON game_channels
  FOR EACH ROW EXECUTE FUNCTION sync_discovery('community');

INSERT INTO discovery_cards
SELECT 'recommended',d.id,d.snapshot,d.position,trim(v.manifest->>'genre'),d.searchable
FROM directory_cards d JOIN versions v USING(snapshot)
UNION ALL
SELECT 'community',g.id,c.community,g.position,trim(v.manifest->>'genre'),directory_label(g.id,v.manifest)
FROM games g JOIN game_channels c ON c.game=g.id JOIN versions v ON v.snapshot=c.community
WHERE NOT c.blocked;
COMMIT;
