-- Additive forward migration enabling independent Threads OAuth persistence.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conname, conrelid::regclass AS tbl
    FROM pg_constraint
    WHERE conrelid IN ('sp_provider_meta_flows'::regclass, 'sp_provider_meta_connections'::regclass)
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) LIKE '%instagram%' OR pg_get_constraintdef(oid) LIKE '%configuration_identity%')
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
END $$;

ALTER TABLE sp_provider_meta_flows
  ADD CONSTRAINT sp_provider_meta_flows_provider_v2_check
    CHECK (provider IN ('instagram','facebook','threads')),
  ADD CONSTRAINT sp_provider_meta_flows_config_v2_check
    CHECK (char_length(configuration_identity)<=296 AND configuration_identity ~ '^(instagram|facebook|threads):[0-9]{1,32}:[a-z0-9.-]+$' AND split_part(configuration_identity,':',1)=provider);

ALTER TABLE sp_provider_meta_connections
  ADD CONSTRAINT sp_provider_meta_connections_provider_v2_check
    CHECK (provider IN ('instagram','facebook','threads')),
  ADD CONSTRAINT sp_provider_meta_connections_config_v2_check
    CHECK (char_length(configuration_identity)<=296 AND configuration_identity ~ '^(instagram|facebook|threads):[0-9]{1,32}:[a-z0-9.-]+$' AND split_part(configuration_identity,':',1)=provider);
