BEGIN;
-- A creator can feature public works without changing the release pointer.
ALTER TABLE game_owners ADD COLUMN display_rank integer NOT NULL DEFAULT 0 CHECK(display_rank BETWEEN 0 AND 999);
CREATE INDEX creator_showcase ON game_owners(owner,display_rank DESC, game);
CREATE INDEX community_played ON community_opens(actor,game) WHERE actor IS NOT NULL;

CREATE TABLE review_rounds (
 game text NOT NULL, revision int NOT NULL, snapshot text NOT NULL,
 issues jsonb NOT NULL, replies jsonb NOT NULL DEFAULT '{}',
 generation int NOT NULL, appeal text NOT NULL DEFAULT '', finding text NOT NULL DEFAULT '',
 state text NOT NULL CHECK (state IN ('open','answered','appealed','waived','submitted','approved','returned')),
 candidate text, stamp int NOT NULL DEFAULT 1, reviewer text NOT NULL,
 arbiter text, changed timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(game,revision), FOREIGN KEY(game,snapshot) REFERENCES versions(game,snapshot),
 FOREIGN KEY(game,candidate) REFERENCES versions(game,snapshot)
);
CREATE INDEX review_appeals ON review_rounds(changed) WHERE state='appealed';

-- One cohort entry per signed-in player, version and reported level.
-- Empty level is the first actual start of that version.
CREATE TABLE return_cohorts (
 snapshot text REFERENCES versions(snapshot), level text NOT NULL,
 owner text REFERENCES players(id), run text REFERENCES runs(id) ON DELETE CASCADE,
 began timestamptz NOT NULL, PRIMARY KEY(snapshot,level,owner)
);
CREATE INDEX cohort_recent ON return_cohorts(snapshot, began DESC, level, owner);
CREATE INDEX return_visit ON runs(snapshot,owner,started) WHERE owner IS NOT NULL;
INSERT INTO return_cohorts
 SELECT DISTINCT ON (snapshot,owner) snapshot,'',owner,id,started FROM runs
 WHERE owner IS NOT NULL ORDER BY snapshot,owner,started,id;
INSERT INTO return_cohorts
 SELECT DISTINCT ON (snapshot,level,owner) snapshot,level,owner,id,reported
 FROM sdk_level_results s JOIN runs r ON s.run=r.id WHERE reported IS NOT NULL AND owner IS NOT NULL
 ORDER BY snapshot,level,owner,reported,id;
CREATE FUNCTION join_return_cohort() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='runs' THEN
  IF NEW.owner IS NOT NULL THEN
   INSERT INTO return_cohorts VALUES (NEW.snapshot,'',NEW.owner,NEW.id,NEW.started)
    ON CONFLICT(snapshot,level,owner) DO UPDATE SET began=excluded.began,run=excluded.run
    WHERE excluded.began<return_cohorts.began;
  END IF;
 ELSIF NEW.reported IS NOT NULL THEN
  INSERT INTO return_cohorts SELECT snapshot,NEW.level,owner,id,NEW.reported FROM runs
   WHERE id=NEW.run AND owner IS NOT NULL
   ON CONFLICT(snapshot,level,owner) DO UPDATE SET began=excluded.began,run=excluded.run
   WHERE excluded.began<return_cohorts.began;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cohort_run AFTER INSERT ON runs FOR EACH ROW EXECUTE FUNCTION join_return_cohort();
CREATE TRIGGER cohort_level AFTER INSERT ON sdk_level_results FOR EACH ROW EXECUTE FUNCTION join_return_cohort();
COMMIT;
