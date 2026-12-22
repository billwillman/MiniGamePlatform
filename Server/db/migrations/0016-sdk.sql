BEGIN;
-- Historical events never had a report timestamp. Preserve this distinction.
ALTER TABLE sdk_level_results ADD COLUMN IF NOT EXISTS reported timestamptz;
ALTER TABLE sdk_level_results ALTER COLUMN reported SET DEFAULT clock_timestamp();
ALTER TABLE sdk_level_results ADD COLUMN IF NOT EXISTS attempt integer NOT NULL DEFAULT 1 CHECK(attempt BETWEEN 1 AND 1000000);
ALTER TABLE sdk_level_results DROP CONSTRAINT sdk_level_results_pkey,
 ADD PRIMARY KEY(run,level,attempt);
COMMIT;
