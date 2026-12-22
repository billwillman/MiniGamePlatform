BEGIN;
CREATE TABLE realtime_tickets (
  owner text PRIMARY KEY REFERENCES players(id),
  digest text NOT NULL UNIQUE,
  game text NOT NULL,
  channel text NOT NULL CHECK(channel IN ('community','recommended')),
  snapshot text NOT NULL,
  FOREIGN KEY (game,snapshot) REFERENCES versions(game,snapshot),
  expires timestamptz NOT NULL
);
CREATE INDEX realtime_ticket_expiry ON realtime_tickets(expires);
CREATE TABLE realtime_results (
  code text PRIMARY KEY,
  game text NOT NULL, channel text NOT NULL, snapshot text NOT NULL,
  participants text[] NOT NULL,
  scores integer[] NOT NULL,
  winners integer[] NOT NULL,
  ticks integer NOT NULL,
  finished timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (game,snapshot) REFERENCES versions(game,snapshot)
);
CREATE INDEX realtime_history ON realtime_results(game,channel,snapshot,finished DESC);
COMMIT;
