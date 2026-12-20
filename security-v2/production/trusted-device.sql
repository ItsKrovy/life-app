-- Apply as the authority schema owner before enabling signed device renewal.
-- PostgreSQL generated a table-level name for the original two-column
-- constraint. Match its definition, never an unrelated numbered check.
DO $migration$
DECLARE
  previous_name name;
BEGIN
  ALTER TABLE life_auth.device ADD COLUMN IF NOT EXISTS trusted_key text UNIQUE;
  SELECT conname INTO previous_name FROM pg_constraint
    WHERE conrelid = 'life_auth.device'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) =
        $old$CHECK (((trusted_key IS NULL) OR (platform = ANY (ARRAY['android'::text, 'windows'::text]))))$old$;
  IF previous_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE life_auth.device DROP CONSTRAINT %I', previous_name);
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'life_auth.device'::regclass
      AND conname = 'device_trusted_key_check') THEN
    ALTER TABLE life_auth.device ADD CONSTRAINT device_trusted_key_check CHECK (
      trusted_key IS NULL OR platform IN ('android', 'windows', 'web', 'tauri')
    );
  END IF;
END
$migration$;
