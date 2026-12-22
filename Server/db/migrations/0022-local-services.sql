BEGIN;
-- A code is short-lived. An account owns one active invitation, replaced after expiry.
CREATE TABLE peer_pairs (
 host text PRIMARY KEY REFERENCES players(id), code text NOT NULL UNIQUE,
 guest text REFERENCES players(id), accepted boolean NOT NULL DEFAULT false,
 a smallint CHECK (a BETWEEN 0 AND 2), b smallint CHECK (b BETWEEN 0 AND 2),
 closed boolean NOT NULL DEFAULT false, expires timestamptz NOT NULL,
 CHECK (guest IS NULL OR guest<>host)
);
CREATE INDEX pair_expiry ON peer_pairs(expires);
CREATE TABLE peer_limits (
 owner text PRIMARY KEY REFERENCES players(id), until_at timestamptz NOT NULL, total integer NOT NULL
);
CREATE INDEX peer_limit_expiry ON peer_limits(until_at);
CREATE TABLE alert_settings (
 owner text PRIMARY KEY REFERENCES players(id), enabled boolean NOT NULL
);
CREATE TABLE alert_outbox (
 id bigserial PRIMARY KEY, owner text NOT NULL REFERENCES players(id), kind text NOT NULL,
 origin text NOT NULL, created timestamptz NOT NULL DEFAULT now(), delivered timestamptz,
 worker text, UNIQUE(owner,kind,origin)
);
CREATE INDEX pending_alerts ON alert_outbox(id) WHERE delivered IS NULL;
CREATE INDEX latest_alerts ON alert_outbox(owner,id DESC);
CREATE INDEX alert_expiry ON alert_outbox(created);
CREATE FUNCTION queue_wish_alert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO alert_outbox(owner,kind,origin)
 SELECT NEW.recipient,'wish',NEW.id::text FROM alert_settings WHERE owner=NEW.recipient AND enabled
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END;
$$;
CREATE TRIGGER wish_alert AFTER INSERT ON wish_links FOR EACH ROW EXECUTE FUNCTION queue_wish_alert();
-- Only public, unfiltered first pages. No login data or user query strings.
CREATE UNLOGGED TABLE catalog_shared (
 slot text PRIMARY KEY, revision bigint NOT NULL, payload text NOT NULL
);
COMMIT;
