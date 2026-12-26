-- Additive forward migration enabling Bilibili jobs in live delivery queue.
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
  ADD CONSTRAINT sp_live_jobs_platform_v4_check
    CHECK (platform IN ('instagram','facebook','tiktok','threads','youtube','bilibili')),
  ADD CONSTRAINT sp_live_jobs_mode_v4_check
    CHECK (
      (platform='tiktok' AND mode='draft')
      OR (platform IN ('instagram','facebook') AND mode='reel')
      OR (platform IN ('threads','bilibili') AND mode='video')
      OR (platform='youtube' AND mode='short')
    ),
  ADD CONSTRAINT sp_live_jobs_privacy_v4_check
    CHECK (
      (platform='youtube' AND privacy IN ('public','unlisted','private'))
      OR (platform<>'youtube' AND privacy IS NULL)
    );
