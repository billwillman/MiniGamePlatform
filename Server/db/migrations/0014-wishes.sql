BEGIN;
CREATE TABLE wishes(
 id bigserial PRIMARY KEY, owner text NOT NULL REFERENCES players(id), nonce uuid NOT NULL,
 title text NOT NULL CHECK(char_length(title) BETWEEN 2 AND 60),
 detail text NOT NULL CHECK(char_length(detail) BETWEEN 2 AND 600),
 created timestamptz NOT NULL DEFAULT now(), revision integer NOT NULL DEFAULT 1,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','published','planned','delivered','rejected','hidden')),
 feedback text NOT NULL DEFAULT '',
 UNIQUE(owner,nonce)
);
CREATE INDEX wish_by_author ON wishes(owner,id DESC);
CREATE INDEX wish_review ON wishes(state,id DESC);
CREATE INDEX wish_public ON wishes(id DESC) WHERE state IN ('published','planned','delivered');
CREATE TABLE wish_votes(
 wish bigint NOT NULL REFERENCES wishes(id), owner text NOT NULL REFERENCES players(id),
 PRIMARY KEY(wish,owner)
);
CREATE INDEX wish_personal ON wish_votes(owner,wish DESC);
CREATE TABLE wish_counts(
 wish bigint NOT NULL REFERENCES wishes(id), shard smallint NOT NULL,
 amount bigint NOT NULL CHECK(amount>=0), PRIMARY KEY(wish,shard)
);
CREATE FUNCTION count_wish() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   INSERT INTO wish_counts VALUES(NEW.wish,hashtext(NEW.owner)&31,1)
   ON CONFLICT(wish,shard) DO UPDATE SET amount=wish_counts.amount+1;
 ELSE
   UPDATE wish_counts SET amount=amount-1 WHERE wish=OLD.wish AND shard=(hashtext(OLD.owner)&31);
 END IF;
 RETURN NULL;
END
$$;
CREATE TRIGGER wish_counter AFTER INSERT OR DELETE ON wish_votes FOR EACH ROW EXECUTE FUNCTION count_wish();
CREATE TABLE wish_reports(
 id bigserial PRIMARY KEY,wish bigint NOT NULL REFERENCES wishes(id),owner text NOT NULL REFERENCES players(id),
 reason text NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 result text CHECK(result IN ('dismiss','hidden')), resolved timestamptz,
 UNIQUE(wish,owner)
);
CREATE INDEX wish_pending_reports ON wish_reports(wish,id) WHERE result IS NULL;
CREATE TABLE wish_decisions(
 wish bigint NOT NULL REFERENCES wishes(id),revision integer NOT NULL,operator text NOT NULL,
 action text NOT NULL,feedback text NOT NULL,complaint bigint REFERENCES wish_reports(id),
 created timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(wish,revision)
);
COMMIT;
