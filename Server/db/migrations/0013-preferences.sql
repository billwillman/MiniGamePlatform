BEGIN;
CREATE TABLE player_interests(
 owner text PRIMARY KEY REFERENCES players(id), enabled boolean NOT NULL DEFAULT true,
 genres jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(genres)='array')
);
CREATE TABLE muted_games(
 owner text NOT NULL REFERENCES players(id),game text NOT NULL REFERENCES games(id),
 PRIMARY KEY(owner,game)
);
CREATE INDEX muted_totals ON muted_games(game,owner);
CREATE INDEX plays_by_day ON daily_plays(day DESC, game) INCLUDE(plays);
CREATE INDEX live_genre ON versions((manifest->>'genre'),game) WHERE approved;
CREATE FUNCTION count_muted_game() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN PERFORM add_game_count(NEW.game,'muted',NEW.owner,1);
 ELSE PERFORM add_game_count(OLD.game,'muted',OLD.owner,-1);
 END IF;
 RETURN NULL;
END
$$;
CREATE TRIGGER mute_count AFTER INSERT OR DELETE ON muted_games FOR EACH ROW EXECUTE FUNCTION count_muted_game();
COMMIT;
