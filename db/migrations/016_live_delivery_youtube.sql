-- Additive forward migration enabling YouTube Shorts jobs and explicit privacy in live delivery queue.
ALTER TABLE sp_live_jobs
  ADD COLUMN IF NOT EXISTS privacy text;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'sp_live_jobs'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) LIKE '%instagram%'
        OR pg_get_constraintdef(oid) LIKE '%mode%'
        OR pg_get_constraintdef(oid) LIKE '%privacy%'
      )
  LOOP
    EXECUTE format('ALTER TABLE sp_live_jobs DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE sp_live_jobs
  ADD CONSTRAINT sp_live_jobs_platform_v3_check
    CHECK (platform IN ('instagram','facebook','tiktok','threads','youtube')),
  ADD CONSTRAINT sp_live_jobs_mode_v3_check
    CHECK (
      (platform='tiktok' AND mode='draft')
      OR (platform IN ('instagram','facebook') AND mode='reel')
      OR (platform='threads' AND mode='video')
      OR (platform='youtube' AND mode='short')
    ),
  ADD CONSTRAINT sp_live_jobs_privacy_v3_check
    CHECK (
      (platform='youtube' AND privacy IN ('public','unlisted','private'))
      OR (platform<>'youtube' AND privacy IS NULL)
    );
