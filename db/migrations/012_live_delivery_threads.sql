-- Additive forward migration enabling Threads video jobs in live delivery queue.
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
        OR pg_get_constraintdef(oid) LIKE '%caption%'
      )
  LOOP
    EXECUTE format('ALTER TABLE sp_live_jobs DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE sp_live_jobs
  ADD CONSTRAINT sp_live_jobs_platform_v2_check
    CHECK (platform IN ('instagram','facebook','tiktok','threads')),
  ADD CONSTRAINT sp_live_jobs_mode_v2_check
    CHECK ((platform='tiktok' AND mode='draft') OR (platform IN ('instagram','facebook') AND mode='reel') OR (platform='threads' AND mode='video')),
  ADD CONSTRAINT sp_live_jobs_caption_v2_check
    CHECK ((platform='threads' AND char_length(caption)<=500) OR (platform<>'threads' AND char_length(caption)<=2200));
