-- Apply as the authority schema owner before enabling trusted native sessions.
ALTER TABLE life_auth.device ADD COLUMN IF NOT EXISTS trusted_key text UNIQUE
  CHECK (trusted_key IS NULL OR platform IN ('android', 'windows'));
