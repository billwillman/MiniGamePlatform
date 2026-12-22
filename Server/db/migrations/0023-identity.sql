BEGIN;
ALTER TABLE player_sessions ADD COLUMN public_id uuid NOT NULL DEFAULT gen_random_uuid();
CREATE INDEX identity_sessions ON player_sessions(owner,expires DESC);
CREATE UNIQUE INDEX identity_session_public_id ON player_sessions(public_id);
CREATE TABLE player_privacy (
 owner text PRIMARY KEY REFERENCES players(id), revision int NOT NULL DEFAULT 0,
 playing boolean NOT NULL DEFAULT false,
 boards text NOT NULL DEFAULT 'all' CHECK (boards IN ('all','mutual','private')),
 awards text NOT NULL DEFAULT 'private' CHECK (awards IN ('all','mutual','private')),
 photo text CHECK(length(photo)=12288)
);
CREATE TABLE player_target_optouts(
 owner text REFERENCES players(id),game text REFERENCES games(id),PRIMARY KEY(owner,game)
);
CREATE TABLE local_identities(
 owner text REFERENCES players(id), provider text CHECK (provider IN ('demo-a','demo-b')),
 subject text NOT NULL, linked timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner,provider),UNIQUE(provider,subject)
);
CREATE TABLE playing_now(
 owner text PRIMARY KEY REFERENCES players(id),run text NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
 session_id uuid NOT NULL, expires timestamptz NOT NULL
);
CREATE INDEX playing_expiry ON playing_now(expires);
CREATE INDEX playing_by_run ON playing_now(run);
CREATE TABLE privacy_cleanups(
 owner text PRIMARY KEY REFERENCES players(id),created timestamptz NOT NULL DEFAULT now(),
 processed timestamptz
);
CREATE INDEX privacy_cleanup_pending ON privacy_cleanups(created) WHERE processed IS NULL;
-- Dev rehearsal only. The web API cannot enqueue a cleanup. Select opted-in disposable fixtures.
CREATE FUNCTION fp_cleanup_test_profiles() RETURNS int LANGUAGE plpgsql AS $$
DECLARE batch text[];
BEGIN
 SELECT array_agg(q.owner) INTO batch FROM (
   SELECT j.owner FROM privacy_cleanups j JOIN players p ON p.id=j.owner
   WHERE j.processed IS NULL AND p.email LIKE '%@erase.example.test'
   ORDER BY j.created LIMIT 32 FOR UPDATE OF j SKIP LOCKED
 ) q;
 IF batch IS NULL THEN RETURN 0; END IF;
 DELETE FROM player_sessions WHERE owner=ANY(batch);
 DELETE FROM playing_now WHERE owner=ANY(batch);
 DELETE FROM local_identities WHERE owner=ANY(batch);
 DELETE FROM player_target_optouts WHERE owner=ANY(batch);
 DELETE FROM player_privacy WHERE owner=ANY(batch);
 DELETE FROM player_profiles WHERE owner=ANY(batch);
 DELETE FROM saves WHERE owner=ANY(batch);
 DELETE FROM reactions WHERE owner=ANY(batch);
 DELETE FROM follows WHERE owner=ANY(batch) OR target=ANY(batch);
 UPDATE privacy_cleanups SET processed=now() WHERE owner=ANY(batch);
 RETURN cardinality(batch);
END;
$$;
CREATE FUNCTION fp_mutual(viewer text,subject text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM follows WHERE owner=viewer AND target=subject)
  AND EXISTS(SELECT 1 FROM follows WHERE owner=subject AND target=viewer)
$$;
CREATE FUNCTION fp_can_see(viewer text,subject text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT viewer=subject OR (
    NOT EXISTS(SELECT 1 FROM blocks WHERE (owner=viewer AND target=subject) OR (owner=subject AND target=viewer))
    AND NOT EXISTS(SELECT 1 FROM player_reports WHERE hidden AND target IN (subject,viewer))
  )
$$;
CREATE FUNCTION fp_board_allowed(viewer text,subject text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT viewer=subject OR (fp_can_see(viewer,subject) AND
    CASE coalesce((SELECT boards FROM player_privacy WHERE owner=subject),'all')
      WHEN 'all' THEN TRUE WHEN 'mutual' THEN fp_mutual(viewer,subject) ELSE FALSE END)
$$;
CREATE FUNCTION fp_award_allowed(viewer text,subject text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT viewer=subject OR (viewer<>'' AND fp_can_see(viewer,subject) AND
    CASE coalesce((SELECT awards FROM player_privacy WHERE owner=subject),'private')
      WHEN 'all' THEN TRUE WHEN 'mutual' THEN fp_mutual(viewer,subject) ELSE FALSE END)
$$;
COMMIT;
