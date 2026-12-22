BEGIN;
-- UTC windows are assigned by server-side run start, including offline retries.
CREATE TABLE sdk_periods (
 snapshot text NOT NULL REFERENCES versions(snapshot), owner text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 board text NOT NULL, period text NOT NULL CHECK(period IN ('day','week','month')), window_start date NOT NULL,
 score integer NOT NULL CHECK(score>=0), priority integer NOT NULL CHECK(priority IN (score,-score)),
 achieved timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(snapshot,owner,board,period,window_start)
);
CREATE INDEX sdk_period_top ON sdk_periods(snapshot,board,period,window_start,priority,achieved,owner);
CREATE TABLE sdk_award_events(
 snapshot text NOT NULL REFERENCES versions(snapshot), owner text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 award text NOT NULL, event_id text NOT NULL, amount integer NOT NULL CHECK(amount BETWEEN 1 AND 1000),
 PRIMARY KEY(snapshot,owner,award,event_id)
);
CREATE TABLE sdk_totals(
 snapshot text NOT NULL REFERENCES versions(snapshot), owner text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 award text NOT NULL, total integer NOT NULL CHECK(total BETWEEN 1 AND 1000000),
 PRIMARY KEY(snapshot,owner,award)
);
CREATE TABLE sdk_score_receipts(
 run text NOT NULL REFERENCES runs(id) ON DELETE CASCADE, board text NOT NULL, score integer NOT NULL,
 PRIMARY KEY(run,board)
);
ALTER TABLE realtime_tickets DROP CONSTRAINT realtime_tickets_channel_check;
ALTER TABLE realtime_tickets ADD COLUMN test_hash text;
ALTER TABLE realtime_tickets ADD CONSTRAINT ticket_scope
 CHECK((channel IN ('recommended','community') AND test_hash IS NULL) OR (channel='test' AND test_hash IS NOT NULL));
CREATE TABLE realtime_practice (
 code text PRIMARY KEY, test_hash text NOT NULL REFERENCES creator_playtests(code_hash) ON DELETE CASCADE,
 ticks integer NOT NULL, finished timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMIT;
