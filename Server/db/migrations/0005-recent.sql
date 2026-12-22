BEGIN;
CREATE TABLE IF NOT EXISTS recent_games (
  owner text NOT NULL REFERENCES players(id),
  game text NOT NULL REFERENCES games(id),
  played timestamptz NOT NULL,
  last_run text NOT NULL,
  revision bigint NOT NULL DEFAULT 1,
  hidden boolean NOT NULL DEFAULT false,
  PRIMARY KEY (owner, game)
);
CREATE INDEX IF NOT EXISTS recent_by_player ON recent_games(owner, played DESC, game) WHERE NOT hidden;

-- One row per player and game. Late commits must not rewind the list.
CREATE OR REPLACE FUNCTION remember_recent_game() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO recent_games(owner,game,played,last_run)
  VALUES(NEW.owner,NEW.game,NEW.started,NEW.id)
  ON CONFLICT (owner,game) DO UPDATE SET
    played=EXCLUDED.played, last_run=EXCLUDED.last_run, hidden=false,
    revision=recent_games.revision+1
  WHERE (EXCLUDED.played,EXCLUDED.last_run) > (recent_games.played,recent_games.last_run);
  RETURN NEW;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='remember_recent' AND tgrelid='runs'::regclass) THEN
    LOCK TABLE runs IN SHARE ROW EXCLUSIVE MODE;
    INSERT INTO recent_games(owner,game,played,last_run)
    SELECT DISTINCT ON (owner,game) owner,game,started,id FROM runs
      WHERE owner IS NOT NULL ORDER BY owner,game,started DESC,id DESC
    ON CONFLICT (owner,game) DO NOTHING;
    CREATE TRIGGER remember_recent AFTER INSERT ON runs
      FOR EACH ROW WHEN (NEW.owner IS NOT NULL) EXECUTE FUNCTION remember_recent_game();
  END IF;
END
$$;
COMMIT;
