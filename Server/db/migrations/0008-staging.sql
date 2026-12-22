BEGIN;
CREATE TABLE IF NOT EXISTS preview_grants (
  digest text PRIMARY KEY,
  game text NOT NULL REFERENCES games(id),
  snapshot text NOT NULL REFERENCES versions(snapshot),
  expires timestamptz NOT NULL DEFAULT now() + interval '5 minutes'
);
CREATE INDEX IF NOT EXISTS preview_expiry ON preview_grants(expires);
CREATE TABLE IF NOT EXISTS mail_budget (
  minute timestamptz PRIMARY KEY,
  issued integer NOT NULL
);
COMMIT;
