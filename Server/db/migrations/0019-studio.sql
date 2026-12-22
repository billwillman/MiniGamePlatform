BEGIN;
CREATE TABLE studio_trials (
 snapshot text PRIMARY KEY REFERENCES versions(snapshot), generation int NOT NULL DEFAULT 1,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','pass','failed')),
 queued timestamptz NOT NULL DEFAULT now(), lease uuid, expires timestamptz, tries int NOT NULL DEFAULT 0,
 screenshot bytea
);
CREATE INDEX studio_queue ON studio_trials(queued) WHERE state IN ('queued','running');
CREATE TABLE studio_reports (
 snapshot text REFERENCES studio_trials(snapshot), generation int NOT NULL, report jsonb NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(snapshot,generation)
);
CREATE FUNCTION enqueue_trial() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT FROM game_channels WHERE game=NEW.game) THEN
  INSERT INTO studio_trials(snapshot) VALUES(NEW.snapshot);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trial_after_upload AFTER INSERT ON versions FOR EACH ROW EXECUTE FUNCTION enqueue_trial();
INSERT INTO studio_trials(snapshot) SELECT v.snapshot FROM versions v JOIN game_channels c ON c.game=v.game;

CREATE TABLE media_reviews(
 snapshot text PRIMARY KEY REFERENCES versions(snapshot), trailer text NOT NULL, approved boolean NOT NULL,
 actor text NOT NULL, feedback text NOT NULL, created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE staff_events (
 id bigserial PRIMARY KEY, actor text NOT NULL, role text NOT NULL, path text NOT NULL,
 status int NOT NULL, created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wish_comments (
 id bigserial PRIMARY KEY, wish bigint NOT NULL REFERENCES wishes(id), owner text NOT NULL REFERENCES players(id),
 nonce uuid NOT NULL, body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 320),
 created timestamptz NOT NULL DEFAULT now(), hidden boolean NOT NULL DEFAULT false, UNIQUE(owner,nonce)
);
CREATE INDEX wish_replies ON wish_comments(wish,id DESC) WHERE NOT hidden;
CREATE INDEX wish_frequency ON wish_comments(owner,created DESC);
CREATE TABLE wish_links (
 id bigserial PRIMARY KEY, wish bigint NOT NULL REFERENCES wishes(id), game text NOT NULL, snapshot text NOT NULL,
 recipient text NOT NULL REFERENCES players(id), created timestamptz NOT NULL DEFAULT now(), seen boolean NOT NULL DEFAULT false,
 FOREIGN KEY(game,snapshot) REFERENCES versions(game,snapshot), UNIQUE(wish,game,snapshot)
);
CREATE INDEX wish_delivery ON wish_links(recipient,id DESC);

-- Bounded dashboard reads even when a snapshot has many runs.
CREATE TABLE studio_runs (
 snapshot text REFERENCES versions(snapshot), shard int, starts bigint NOT NULL, finishes bigint NOT NULL,
 PRIMARY KEY(snapshot,shard)
);
INSERT INTO studio_runs SELECT snapshot,hashtext(id)&31,count(*),count(*) FILTER(WHERE finished)
 FROM runs GROUP BY snapshot,hashtext(id)&31;
CREATE FUNCTION update_studio_runs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.finished=NEW.finished THEN RETURN NEW; END IF;
 INSERT INTO studio_runs VALUES(NEW.snapshot,hashtext(NEW.id)&31,(TG_OP='INSERT')::int,
  CASE WHEN NEW.finished THEN 1 WHEN TG_OP='UPDATE' THEN -1 ELSE 0 END)
 ON CONFLICT(snapshot,shard) DO UPDATE SET starts=studio_runs.starts+excluded.starts,
  finishes=studio_runs.finishes+excluded.finishes;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_run_counter AFTER INSERT OR UPDATE OF finished ON runs FOR EACH ROW EXECUTE FUNCTION update_studio_runs();

-- Each run contributes one row per level regardless of out-of-order retries.
CREATE TABLE studio_progress (
 run text REFERENCES runs(id) ON DELETE CASCADE, level text, snapshot text NOT NULL,
 passed boolean NOT NULL, PRIMARY KEY(run,level)
);
CREATE TABLE studio_levels (
 snapshot text REFERENCES versions(snapshot), level text, shard int, entries bigint NOT NULL, completed bigint NOT NULL,
 PRIMARY KEY(snapshot,level,shard)
);
INSERT INTO studio_progress SELECT l.run,l.level,r.snapshot,bool_or(l.passed)
 FROM sdk_level_results l JOIN runs r ON r.id=l.run GROUP BY l.run,l.level,r.snapshot;
INSERT INTO studio_levels SELECT snapshot,level,hashtext(run)&31,count(*),count(*) FILTER(WHERE passed)
 FROM studio_progress GROUP BY snapshot,level,hashtext(run)&31;
CREATE FUNCTION studio_level_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO studio_progress SELECT NEW.run,NEW.level,r.snapshot,NEW.passed FROM runs r WHERE r.id=NEW.run
 ON CONFLICT(run,level) DO UPDATE SET passed=true WHERE NOT studio_progress.passed AND excluded.passed;
 RETURN NEW;
END $$;
CREATE FUNCTION studio_level_summary() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO studio_levels VALUES(NEW.snapshot,NEW.level,hashtext(NEW.run)&31,(TG_OP='INSERT')::int,NEW.passed::int)
 ON CONFLICT(snapshot,level,shard) DO UPDATE SET entries=studio_levels.entries+excluded.entries,
  completed=studio_levels.completed+excluded.completed;
 RETURN NEW;
END $$;
CREATE TRIGGER studio_level_counter AFTER INSERT OR UPDATE ON studio_progress FOR EACH ROW EXECUTE FUNCTION studio_level_summary();
CREATE TRIGGER studio_level_seen AFTER INSERT ON sdk_level_results FOR EACH ROW EXECUTE FUNCTION studio_level_event();
COMMIT;
