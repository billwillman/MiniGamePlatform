BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE TABLE IF NOT EXISTS directory_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS directory_cards (
  id text PRIMARY KEY,
  position integer UNIQUE NOT NULL,
  snapshot text NOT NULL,
  searchable text NOT NULL
);
CREATE INDEX IF NOT EXISTS directory_text ON directory_cards USING gin (searchable gin_trgm_ops);
CREATE OR REPLACE FUNCTION directory_label(game_id text, manifest jsonb) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(game_id || E'\n' || (manifest->>'title') || E'\n' || (manifest->>'genre'))
$$;
CREATE OR REPLACE FUNCTION sync_directory() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.live IS NULL THEN
    DELETE FROM directory_cards WHERE id=NEW.id;
  ELSE
    INSERT INTO directory_cards(id,position,snapshot,searchable)
    SELECT NEW.id, NEW.position, NEW.live, directory_label(NEW.id,manifest)
      FROM versions WHERE snapshot=NEW.live AND game=NEW.id AND approved
    ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot, searchable=excluded.searchable;
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing approved release'; END IF;
  END IF;
  UPDATE directory_state SET revision=revision+1;
  RETURN NULL;
END
$$;
DO $$
BEGIN
  IF NOT EXISTS(SELECT FROM directory_state) THEN
    LOCK TABLE games IN SHARE ROW EXCLUSIVE MODE;
    INSERT INTO directory_cards(id,position,snapshot,searchable)
    SELECT g.id,g.position,g.live,directory_label(g.id,v.manifest)
    FROM games g JOIN versions v ON v.snapshot=g.live WHERE v.approved;
    INSERT INTO directory_state DEFAULT VALUES;
    CREATE TRIGGER published_directory AFTER UPDATE OF live ON games
      FOR EACH ROW WHEN (OLD.live IS DISTINCT FROM NEW.live) EXECUTE FUNCTION sync_directory();
  END IF;
END
$$;
COMMIT;
