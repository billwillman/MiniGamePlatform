BEGIN;
CREATE TABLE engine_jobs (
  source text PRIMARY KEY REFERENCES versions(snapshot),
  engine text NOT NULL CHECK (engine IN ('unity','godot')),
  original text NOT NULL CHECK (original ~ '^[0-9a-f]{64}$'),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','working','testing','done','failed')),
  queued timestamptz NOT NULL DEFAULT now(), tries int NOT NULL DEFAULT 0,
  lease uuid, expires timestamptz, preview_digest text UNIQUE, preview_files jsonb,
  result text UNIQUE REFERENCES versions(snapshot), reason text,
  baseline int, optimized int, parts int,
  CHECK ((state='done') = (result IS NOT NULL)),
  CHECK ((state='testing') = (preview_files IS NOT NULL))
);
CREATE INDEX engine_jobs_original ON engine_jobs(original);
CREATE INDEX engine_jobs_queue ON engine_jobs(queued) WHERE state IN ('queued','working','testing');
CREATE TABLE engine_parts_cache (
  key text PRIMARY KEY, parts jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now()
);
COMMIT;
