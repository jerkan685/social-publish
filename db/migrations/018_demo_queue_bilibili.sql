-- Additive forward migration enabling Bilibili in the local simulation queue.
ALTER TABLE sp_demo_queue_jobs
  DROP CONSTRAINT IF EXISTS sp_demo_queue_jobs_platform_check,
  ADD CONSTRAINT sp_demo_queue_jobs_platform_check CHECK (platform IN ('instagram','facebook','tiktok','threads','youtube','bilibili'));
