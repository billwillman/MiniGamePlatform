BEGIN;
CREATE TABLE live_rooms (
  code text PRIMARY KEY,
  mode text NOT NULL CHECK(mode IN ('quick','friend')),
  first_player text NOT NULL REFERENCES players(id),
  second_player text REFERENCES players(id),
  CHECK (first_player<>second_player),
  created timestamptz NOT NULL DEFAULT clock_timestamp(),
  deadline timestamptz NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  cells text NOT NULL DEFAULT repeat('0',42) CHECK (cells ~ '^[012]{42}$'),
  turn smallint NOT NULL DEFAULT 1 CHECK(turn IN (1,2)),
  last_cell smallint,
  winner smallint CHECK(winner IN (1,2)),
  reason text CHECK(reason IN ('four','draw','resign','timeout','cancel','expired')),
  line smallint[] NOT NULL DEFAULT '{}'
);
CREATE INDEX live_queue ON live_rooms(created,code)
  WHERE mode='quick' AND second_player IS NULL AND reason IS NULL;
CREATE INDEX live_deadline ON live_rooms(deadline) WHERE reason IS NULL;
CREATE INDEX live_retire ON live_rooms(deadline) WHERE reason IS NOT NULL;

-- Only one occupied seat per player across both queues and all processes.
CREATE TABLE room_seats (
  player text PRIMARY KEY REFERENCES players(id),
  room text NOT NULL REFERENCES live_rooms(code) ON DELETE CASCADE
);
CREATE INDEX room_members ON room_seats(room);
CREATE TABLE room_requests (
  player text NOT NULL REFERENCES players(id), nonce uuid NOT NULL,
  intent text NOT NULL, room text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(player,nonce)
);
CREATE INDEX room_requests_age ON room_requests(created);
-- Results outlive the room. One row is the only source for both players' records.
CREATE TABLE room_results (
  code text PRIMARY KEY,
  first_player text NOT NULL REFERENCES players(id),
  second_player text NOT NULL REFERENCES players(id),
  winner smallint CHECK(winner IN (1,2)),
  reason text NOT NULL CHECK(reason IN ('four','draw','resign','timeout')),
  finished timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX room_results_first ON room_results(first_player,finished DESC);
CREATE INDEX room_results_second ON room_results(second_player,finished DESC);
CREATE FUNCTION signal_room() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('flip_room', NEW.code || ':' || NEW.revision);
  RETURN NULL;
END
$$;
CREATE TRIGGER room_change AFTER UPDATE OF revision ON live_rooms
  FOR EACH ROW EXECUTE FUNCTION signal_room();
COMMIT;
