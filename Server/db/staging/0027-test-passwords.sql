BEGIN;
-- Included only in the isolated IPv4 staging distribution.
CREATE TABLE staging_passwords (
  owner text PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  salt text NOT NULL CHECK (salt ~ '^[a-f0-9]{32}$'),
  derived text NOT NULL CHECK (derived ~ '^[a-f0-9]{64}$')
);
COMMIT;
