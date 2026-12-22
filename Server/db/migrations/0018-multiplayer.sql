BEGIN;
CREATE TABLE rally_rooms (
 code text PRIMARY KEY,
 game text NOT NULL,
 channel text NOT NULL CHECK(channel IN ('community','recommended')),
 snapshot text NOT NULL,
 FOREIGN KEY (game,snapshot) REFERENCES versions(game,snapshot),
 quick boolean NOT NULL,
 state jsonb NOT NULL,
 phase text NOT NULL CHECK(phase IN ('waiting','playing','ended')),
 revision integer NOT NULL DEFAULT 1,
 deadline timestamptz NOT NULL,
 created timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX rally_queue ON rally_rooms(game,channel,snapshot,created,code)
 WHERE quick AND phase='waiting';
CREATE INDEX rally_expiry ON rally_rooms(deadline) WHERE phase<>'ended';
CREATE INDEX rally_retire ON rally_rooms(deadline) WHERE phase='ended';
CREATE TABLE rally_seats (
 player text NOT NULL REFERENCES players(id),
 game text NOT NULL, channel text NOT NULL, snapshot text NOT NULL,
 room text NOT NULL REFERENCES rally_rooms(code) ON DELETE CASCADE,
 PRIMARY KEY(player,game,channel,snapshot)
);
CREATE INDEX rally_members ON rally_seats(room);
CREATE TABLE rally_requests (
 player text NOT NULL REFERENCES players(id),
 nonce uuid NOT NULL, intent text NOT NULL, room text NOT NULL,
 created timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(player,nonce)
);
CREATE INDEX rally_request_age ON rally_requests(created);
CREATE TABLE rally_results (
 code text PRIMARY KEY,
 game text NOT NULL, channel text NOT NULL, snapshot text NOT NULL,
 participants text[] NOT NULL, winners integer[] NOT NULL, scores integer[] NOT NULL,
 reason text NOT NULL, finished timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX rally_history ON rally_results(game,channel,snapshot,finished DESC);
CREATE TRIGGER rally_change AFTER UPDATE OF revision ON rally_rooms
 FOR EACH ROW EXECUTE FUNCTION signal_room();
COMMIT;
