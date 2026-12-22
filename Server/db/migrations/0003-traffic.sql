BEGIN;
CREATE TABLE IF NOT EXISTS login_challenges(
 id text PRIMARY KEY, email text NOT NULL UNIQUE, digest text NOT NULL,
 issued timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL, attempts int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS feed_pages(
 id text PRIMARY KEY, owner text NOT NULL, ids jsonb NOT NULL, expires timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS challenge_expiry ON login_challenges(expires);
CREATE INDEX IF NOT EXISTS session_expiry ON player_sessions(expires);
CREATE INDEX IF NOT EXISTS page_expiry ON feed_pages(expires);
CREATE INDEX IF NOT EXISTS player_recent ON runs(owner,started DESC,game) WHERE owner IS NOT NULL;
CREATE INDEX IF NOT EXISTS reactions_per_game ON reactions(game,kind,owner);
CREATE INDEX IF NOT EXISTS comment_queue ON comments(hidden,created DESC);

-- Shard popular game counters. No global counter is updated on each request.
CREATE TABLE IF NOT EXISTS game_counts(
 game text NOT NULL, shard smallint NOT NULL, metric text NOT NULL, value bigint NOT NULL,
 PRIMARY KEY(game,metric,shard)
);
CREATE TABLE IF NOT EXISTS daily_plays(
 day date NOT NULL, game text NOT NULL, shard smallint NOT NULL, plays bigint NOT NULL,
 PRIMARY KEY(day,game,shard)
);

CREATE OR REPLACE FUNCTION add_game_count(g text, k text, identifier text, delta bigint) RETURNS void
LANGUAGE sql AS $$
 INSERT INTO game_counts(game,shard,metric,value)
 VALUES (g,hashtext(identifier) & 31,k,delta)
 ON CONFLICT(game,metric,shard) DO UPDATE SET value=game_counts.value+excluded.value
$$;
CREATE OR REPLACE FUNCTION record_metric() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='impressions' THEN
   PERFORM add_game_count(NEW.game,NEW.kind,NEW.card,1);
 ELSIF TG_TABLE_NAME='reactions' THEN
   IF TG_OP='DELETE' THEN
     PERFORM add_game_count(OLD.game,OLD.kind,OLD.owner,-1);
   ELSE
     PERFORM add_game_count(NEW.game,NEW.kind,NEW.owner,1);
   END IF;
 ELSIF TG_OP='INSERT' THEN
   PERFORM add_game_count(NEW.game,'play',NEW.id,1);
   INSERT INTO daily_plays VALUES ((NEW.started AT TIME ZONE 'UTC')::date,NEW.game,hashtext(NEW.id)&31,1)
   ON CONFLICT(day,game,shard) DO UPDATE SET plays=daily_plays.plays+1;
 ELSE
   IF NEW.millis>OLD.millis THEN
     PERFORM add_game_count(NEW.game,'millis',NEW.id,NEW.millis-OLD.millis);
   END IF;
   IF NEW.finished AND NOT OLD.finished THEN
     PERFORM add_game_count(NEW.game,'finish',NEW.id,1);
   END IF;
 END IF;
 RETURN NULL;
END
$$;
-- Only the initial migration reads the raw history. Do not recount on restart.
DO $$
BEGIN
 IF NOT EXISTS(SELECT FROM local_seeds WHERE name='counters-v1') THEN
   LOCK TABLE impressions,reactions,runs IN SHARE ROW EXCLUSIVE MODE;
   INSERT INTO game_counts
   SELECT game,hashtext(card)&31,kind,count(*) FROM impressions GROUP BY 1,2,3
   UNION ALL SELECT game,hashtext(owner)&31,kind,count(*) FROM reactions GROUP BY 1,2,3
   UNION ALL SELECT game,hashtext(id)&31,'play',count(*) FROM runs GROUP BY 1,2
   UNION ALL SELECT game,hashtext(id)&31,'millis',sum(millis) FROM runs GROUP BY 1,2
   UNION ALL SELECT game,hashtext(id)&31,'finish',count(*) FROM runs WHERE finished GROUP BY 1,2;
   INSERT INTO daily_plays SELECT (started AT TIME ZONE 'UTC')::date,game,hashtext(id)&31,count(*) FROM runs GROUP BY 1,2,3;
   CREATE TRIGGER impression_count AFTER INSERT ON impressions FOR EACH ROW EXECUTE FUNCTION record_metric();
   CREATE TRIGGER reaction_count AFTER INSERT OR DELETE ON reactions FOR EACH ROW EXECUTE FUNCTION record_metric();
   CREATE TRIGGER run_count AFTER INSERT OR UPDATE ON runs FOR EACH ROW EXECUTE FUNCTION record_metric();
   INSERT INTO local_seeds VALUES('counters-v1');
 END IF;
END
$$;
COMMIT;
